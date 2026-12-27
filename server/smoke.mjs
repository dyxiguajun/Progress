import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('server authenticates, validates, persists and protects revisions', { timeout: 20_000 }, async () => {
  const token = randomBytes(32).toString('hex');
  const directory = await mkdtemp(join(tmpdir(), 'progress-server-'));
  const headers = { Authorization: `Bearer ${token}` };
  const workspace = { schema: 'progress/workspace/v1', name: '服务器备份', theme: 'dark', cards: [], components: [], instances: [] };
  let child;
  async function start(apiOnly = false, codex = false) {
    child = spawn(process.execPath, ['server-dist/index.js'], {
      env: { ...process.env, PROGRESS_TOKEN_FILE: '', PROGRESS_TOKEN: token, PROGRESS_DATA_DIR: directory,
        PROGRESS_CODEX: codex ? '1' : '0', PROGRESS_CODEX_BIN: codex ? join(process.cwd(), 'tests/fixtures/fake-codex.mjs') : '', PROGRESS_TEST_SCENARIO: 'hosted',
        PROGRESS_CODEX_TAILNET_OWNER: codex ? 'owner@example.test' : '',
        PROGRESS_CODEX_TAILNET_ORIGIN: codex ? 'https://progress.example.ts.net:9443' : '',
        PORT: '0', HOST: '127.0.0.1', PROGRESS_API_ONLY: apiOnly ? '1' : '0' },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    const line = await Promise.race([
      once(child.stdout, 'data').then(([chunk]) => chunk.toString()),
      once(child, 'exit').then(([code]) => { throw new Error(`Server exited: ${code}`); })
    ]);
    const port = line.match(/port: (\d+)/)?.[1];
    assert.ok(port, line);
    return `http://127.0.0.1:${port}`;
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  try {
    let base = await start();
    const path = '/api/v1/workspace';
    const read = (method = 'GET') => fetch(base + path, { method, headers });
    const put = (data, revision) => fetch(base + path, { method: 'PUT', headers: {
      ...headers, 'Content-Type': 'application/json', ...(revision ? { 'If-Match': revision } : {})
    }, body: JSON.stringify(data) });

    assert.equal((await fetch(base + '/')).status, 200);
    assert.equal((await fetch(base + '/xigua-art/shell.js?v=gray-1')).headers.get('cache-control'), 'private, max-age=600');
    for (const resource of ['/', '/xigua-art/credits.html', '/assets/missing.js', '/api/v1/health', path]) {
      assert.equal((await fetch(base + resource)).headers.get('cache-control'), 'no-store');
    }
    assert.equal((await fetch(base + '/api/v1/health')).status, 200);
    assert.equal((await fetch(base + path)).status, 401);
    assert.equal((await fetch(base + path, { headers: { Authorization: 'Bearer incorrect' } })).status, 401);
    assert.equal((await fetch(base + path, { method: 'OPTIONS' })).headers.get('Access-Control-Allow-Origin'), null);
    assert.equal((await fetch(base + '/package.json')).status, 404);
    const empty = await read('HEAD');
    assert.equal(empty.headers.get('ETag'), '"empty"');
    assert.equal(await empty.text(), '');
    assert.equal((await put(workspace)).status, 428);
    assert.equal((await put({}, '"empty"')).status, 422);
    const oversized = await new Promise((resolve, reject) => {
      const req = request(base + path, { method: 'PUT', headers: {
        ...headers, 'Content-Type': 'application/json', 'If-Match': '"empty"', 'Content-Length': 2 * 1024 * 1024 + 1,
      } }, response => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject);
      req.end();
    });
    assert.equal(oversized, 413);
    const results = await Promise.all([put(workspace, '"empty"'), put(workspace, '"empty"')]);
    assert.deepEqual(results.map(r => r.status).sort(), [204, 412]);
    const revision = results.find(r => r.ok).headers.get('ETag');

    await stop();
    base = await start(true);
    assert.equal((await fetch(base + '/')).status, 404);
    const restored = await read();
    assert.equal(restored.headers.get('ETag'), revision);
    assert.equal(restored.headers.get('X-Progress-Revision'), revision);
    assert.equal(restored.headers.get('Cache-Control'), 'no-store, no-transform');
    assert.deepEqual(await restored.json(), workspace);
    await stop();
    base = await start(true, true);
    const codex = (route, method = 'GET') => fetch(base + '/api/v1/codex/' + route, { method, headers });
    assert.equal((await (await fetch(base + '/api/v1/health')).json()).codex, true);
    assert.equal((await fetch(base + '/api/v1/codex/status')).status, 401);
    assert.equal((await (await codex('status')).json()).state, 'signed-out');
    const proxy = { Host: 'progress.example.ts.net:9443', 'X-Forwarded-Proto': 'https', 'Tailscale-User-Login': 'owner@example.test' };
    const viaProxy = (path, extra = {}) => new Promise((resolve, reject) => {
      const req = request(base + '/api/v1/' + path, { headers: { ...proxy, ...extra } }, response => {
        let body = '';
        response.setEncoding('utf8').on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, json: () => JSON.parse(body) }));
        response.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal((await (await viaProxy('health')).json()).codexAccess, 'tailnet');
    assert.equal((await viaProxy('codex/status')).status, 200);
    assert.equal((await viaProxy('codex/status', {'Tailscale-User-Login': 'guest@example.test'})).status, 401);
    assert.equal((await viaProxy('codex/status', {'X-Forwarded-Proto': 'http'})).status, 401);
    assert.equal((await viaProxy('codex/status', {Origin: 'https://other.example.test'})).status, 401);
    assert.equal((await viaProxy('codex/status', {'Sec-Fetch-Site': 'same-site'})).status, 401);
    assert.equal((await viaProxy('workspace')).status, 401);
    assert.equal((await codex('thread/start', 'POST')).status, 404);
    const login = await codex('login', 'POST');
    assert.equal(login.status, 200);
    const challenge = await login.json();
    assert.deepEqual(challenge, { authUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-CODE' });
    assert.deepEqual(await (await codex('login', 'POST')).json(), challenge);
    // A background sample must exist without a client request triggering a refresh.
    let sample;
    for (let attempt = 0; attempt < 20; ++attempt) {
      await new Promise(resolve => setTimeout(resolve, 30));
      const response = await codex('usage');
      if (response.ok) { sample = await response.json(); break; }
    }
    assert.equal(sample?.limits.rateLimitsByLimitId.codex.primary.usedPercent, 25);
    assert.equal(JSON.stringify(sample).includes('secret'), false);
    assert.equal((await codex('logout', 'POST')).status, 200);
    assert.equal((await (await codex('status')).json()).state, 'signed-out');
    assert.equal((await codex('usage')).status, 503);

  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true });
  }
});
