import { strict as assert } from 'node:assert';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';

const origin = 'https://progress.example.test';
const prefix = '/api/v1/auth';
const workspacePath = '/api/v1/workspace';

test('hosted accounts secure sessions, administration and isolated workspaces', async () => {
  const data = await mkdtemp(join(tmpdir(), 'progress-account-test-'));
  const password = randomBytes(16).toString('hex');
  const memberPassword = randomBytes(16).toString('hex');
  const salt = randomBytes(16);
  const bootstrap = join(data, 'admin.hash');
  await writeFile(bootstrap, salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex'));
  const child = spawn(process.execPath, ['server-dist/index.js'], { env: {
    ...process.env, PORT: '0', HOST: '127.0.0.1', PROGRESS_DATA_DIR: data,
    PROGRESS_ACCOUNTS_ORIGIN: origin, PROGRESS_ADMIN_USERNAME: 'test-admin', PROGRESS_ADMIN_PASSWORD_HASH_FILE: bootstrap,
  } });
  let url;
  let output = '';
  child.stdout.on('data', data => { output += data.toString(); });
  try {
    for (let i = 0; i < 70 && !url; i++) {
      const port = /port: (\d+)/.exec(output)?.[1];
      if (port) url = 'http://127.0.0.1:' + port;
      else await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(url, 'server must start');
    const call = (path, method = 'GET', { body, cookie, account, headers } = {}) => fetch(url + path, {
      method, headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}), ...(account ? { 'X-Progress-Account': account } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const login = (username, password) => call(prefix + '/login', 'POST', { body: { username, password } });
    assert.match(await (await call('/')).text(), /name="progress-accounts"/);
    assert.deepEqual(await (await call(prefix + '/session')).json(), { enabled: true, providers: { google: false, github: false }, user: null });
    assert.equal((await call(workspacePath)).status, 401);
    assert.equal((await call(prefix + '/users')).status, 401);
    assert.equal((await login('test-admin', 'incorrect')).status, 401);
    assert.equal((await call(prefix + '/login', 'POST', { body: { username: 'test-admin', password }, headers: { Origin: 'https://other.example' } })).status, 403);
    const oauthStart = await fetch(url + prefix + '/oauth/google/start', { redirect: 'manual' });
    assert.equal(oauthStart.status, 302);
    assert.match(oauthStart.headers.get('Location'), /auth_error=provider_unavailable/);
    const registered = await call(prefix + '/register', 'POST', { body: { username: 'self-made', email: 'Self@Example.test', password: 'eight-char-password' } });
    assert.equal(registered.status, 201);
    const registeredJson = await registered.json();
    assert.equal(registeredJson.user.email, 'self@example.test');
    assert.equal(registeredJson.user.emailVerified, false);
    assert.ok(registered.headers.get('Set-Cookie'));
    assert.equal((await call(prefix + '/register', 'POST', { body: { username: 'self-made', email: 'other@example.test', password: 'eight-char-password' } })).status, 409);
    assert.equal((await call(prefix + '/register', 'POST', { body: { username: 'other-name', email: 'self@example.test', password: 'eight-char-password' } })).status, 409);
    assert.equal((await call(prefix + '/register', 'POST', { body: { username: 'short-pass', email: 'short@example.test', password: 'tiny' } })).status, 422);
    assert.equal((await login('self@example.test', 'eight-char-password')).status, 200);
    assert.equal((await login('self-made', 'eight-char-password')).status, 200);
    const admin = await login('test-admin', password);
    assert.equal(admin.status, 200);
    const adminCookie = admin.headers.get('Set-Cookie');
    assert.match(adminCookie, /^__Host-progress_session=[a-f0-9]{64}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict$/);
    const adminId = (await admin.json()).user.id;
    const asAdmin = { cookie: adminCookie.split(';')[0], account: adminId };
    const member = await call(prefix + '/users', 'POST', { ...asAdmin, body: { username: 'test-member', password: memberPassword, role: 'admin' } });
    assert.equal(member.status, 201);
    const memberJson = await member.json();
    assert.equal(memberJson.role, 'member');
    const memberLogin = await login('test-member', memberPassword);
    assert.equal(memberLogin.status, 200);
    const asMember = { cookie: memberLogin.headers.get('Set-Cookie').split(';')[0], account: memberJson.id };
    assert.equal((await call(prefix + '/users', 'GET', asMember)).status, 403);
    assert.equal((await call(workspacePath, 'GET', { ...asMember, account: adminId })).status, 403);
    const workspace = { schema: 'progress/workspace/v1', name: 'Account smoke fixture', theme: 'system', components: [], instances: [], cards: [] };
    const write = await call(workspacePath, 'PUT', { ...asAdmin, body: workspace, headers: { 'If-Match': '"empty"' } });
    assert.equal(write.status, 204);
    assert.equal((await (await call(workspacePath, 'GET', asMember)).json()), null);
    assert.equal((await (await call(workspacePath, 'GET', asAdmin)).json()).name, workspace.name);
    assert.equal((await call(workspacePath, 'PUT', { ...asMember, account: adminId, body: workspace, headers: { 'If-Match': '"empty"' } })).status, 403);
    assert.equal((await call(workspacePath, 'PUT', { ...asAdmin, body: workspace, headers: { 'If-Match': '"empty"' } })).status, 412);
    assert.equal((await call(prefix + '/users/' + adminId, 'PATCH', { ...asAdmin, body: { enabled: false } })).status, 403);
    assert.equal((await call(prefix + '/users/' + memberJson.id, 'PATCH', { ...asAdmin, body: { enabled: false } })).status, 204);
    assert.equal((await call(workspacePath, 'GET', asMember)).status, 401);
    assert.equal((await login('test-member', memberPassword)).status, 401);
    assert.equal((await call(prefix + '/logout', 'POST', asAdmin)).status, 204);
    assert.equal((await call(workspacePath, 'GET', asAdmin)).status, 401);
  } finally {
    child.kill();
    if (child.exitCode === null) await once(child, 'exit');
    await rm(data, { recursive: true, force: true });
  }
});
