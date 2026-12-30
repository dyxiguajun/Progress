import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'https://progress.example.test';
const lifecycle = '/api/v1/lifecycle';
const fixture = {
  id: 'coverage-fixture', name: 'Synthetic Coverage', category: '', provider: '', type: 'coverage',
  dates: { start: null, window: '2028-02-29', due: null, grace: null, expiry: '2028-06-01' },
  timezone: 'America/Los_Angeles', recurrence: { mode: 'none', interval: 1, windowDays: null },
  reminders: [{ anchor: 'window', days: 0 }], priority: 'high', verification: 'verified',
  source: '', verifiedOn: null, missing: '', notes: '', url: null, amount: null, currency: 'USD',
  renewalMode: null, autoRenew: null,
};
const importCommand = { action: 'import', document: { format: 'progress/lifecycle-items/v1', items: [fixture] } };

test('lifecycle API isolates accounts, persists revisions and schedules while clients are closed', async () => {
  const data = await mkdtemp(join(tmpdir(), 'progress-lifecycle-'));
  const salt = randomBytes(16), password = randomBytes(16).toString('hex');
  const hash = salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex');
  const bootstrap = join(data, 'admin.hash');
  const clock = join(data, 'clock');
  const simulation = join(data, 'simulation.mjs');
  let child;
  const env = { ...process.env, PORT: '0', HOST: '127.0.0.1', PROGRESS_DATA_DIR: data,
    PROGRESS_ACCOUNTS_ORIGIN: origin, PROGRESS_ADMIN_USERNAME: 'lifecycle-admin',
    PROGRESS_ADMIN_PASSWORD_HASH_FILE: bootstrap, PROGRESS_PUBLIC_SIGNUP: '0' };

  async function start() {
    child = spawn(process.execPath, ['--import', pathToFileURL(simulation).href, 'server-dist/index.js'], { env });
    let output = '';
    child.stdout.on('data', bytes => { output += bytes; });
    for (let i = 0; i < 100; i++) {
      const port = /port: (\d+)/.exec(output)?.[1];
      if (port) return 'http://127.0.0.1:' + port;
      await delay(25);
    }
    assert.fail('Lifecycle server did not listen.');
  }
  async function stop() {
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  }

  try {
    await writeFile(bootstrap, hash);
    await writeFile(clock, '2028-02-29T07:59:00Z');
    await writeFile(simulation, `
      import { readFileSync } from 'node:fs';
      const DateOriginal = globalThis.Date;
      globalThis.Date = class extends DateOriginal {
        constructor(...args) { super(...(args.length ? args : [readFileSync(${JSON.stringify(clock)}, 'utf8')])); }
      };
      const intervalOriginal = globalThis.setInterval;
      globalThis.setInterval = (fn, ms, ...args) => intervalOriginal(fn, ms === 60000 ? 100 : ms, ...args);
    `);
    let base = await start();
    const memberId = randomBytes(16).toString('hex');
    const users = new DatabaseSync(join(data, 'accounts', 'accounts.sqlite'));
    users.prepare("INSERT INTO users (id, username, role, password_hash) VALUES (?, 'lifecycle-member', 'member', ?)").run(memberId, hash);
    users.close();

    const call = (path, { owner, payload, foreignOrigin } = {}) => fetch(base + path, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { Origin: foreignOrigin ?? origin,
        ...(owner ? { Cookie: owner.cookie, 'X-Progress-Account': owner.id } : {}),
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    async function login(username) {
      const res = await call('/api/v1/auth/login', { payload: { username, password } });
      assert.equal(res.status, 200);
      return { id: (await res.json()).user.id, cookie: res.headers.get('set-cookie').split(';')[0] };
    }
    const owner = await login('lifecycle-admin'), member = await login('lifecycle-member');
    assert.equal((await call(lifecycle)).status, 401);
    assert.equal((await call(lifecycle, { owner: { ...member, id: owner.id } })).status, 403);
    const read = await call(lifecycle, { owner });
    assert.match(read.headers.get('cache-control'), /private, no-store/);
    assert.deepEqual((await read.json()).items, []);
    const payload = { revision: 0, command: importCommand };
    assert.equal((await call(lifecycle, { owner, payload, foreignOrigin: 'https://other.test' })).status, 403);
    const updates = await Promise.all([call(lifecycle, { owner, payload }), call(lifecycle, { owner, payload })]);
    assert.deepEqual(updates.map(update => update.status).sort(), [200, 409]);
    const first = await updates.find(update => update.ok).json();
    assert.equal(first.items.length, 1);
    assert.deepEqual(first.reminders, []);
    assert.deepEqual((await (await call(lifecycle, { owner: member })).json()).items, []);
    const again = await (await call(lifecycle, { owner, payload: { ...payload, revision: 1 } })).json();
    assert.deepEqual(again, first);

    // Move the injected wall clock across local midnight without making any HTTP requests.
    await writeFile(clock + '.next', '2028-02-29T08:00:01Z');
    await rename(clock + '.next', clock);
    const database = new DatabaseSync(join(data, 'lifecycle', 'lifecycle.sqlite'), { readOnly: true });
    const stored = database.prepare('SELECT document FROM lifecycle_books WHERE owner=?');
    try {
      let reminders = [];
      for (let i = 0; i < 40 && !reminders.length; i++) {
        await delay(25);
        reminders = JSON.parse(stored.get(owner.id).document).reminders;
      }
      assert.equal(reminders.length, 1);
      assert.equal(reminders[0].scheduledOn, '2028-02-29');
      await delay(125);
      assert.equal(JSON.parse(stored.get(owner.id).document).reminders.length, 1);
    } finally { database.close(); }

    await stop();
    base = await start();
    const readBack = await (await call(lifecycle, { owner })).json();
    assert.equal(readBack.reminders.length, 1);
    const acknowledged = await (await call(lifecycle, { owner, payload: { revision: readBack.revision,
      command: { action: 'acknowledge', id: readBack.reminders[0].id } } })).json();
    assert.ok(acknowledged.reminders[0].acknowledgedAt);
    assert.equal((await call('/api/v1/auth/logout', { owner, payload: {} })).status, 204);
    assert.equal((await call(lifecycle, { owner })).status, 401);
  } finally {
    await stop();
    await rm(data, { recursive: true, force: true });
  }
});
