import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
  async function start(apiOnly = false) {
    child = spawn(process.execPath, ['server-dist/index.js'], {
      env: { ...process.env, PROGRESS_TOKEN_FILE: '', PROGRESS_TOKEN: token, PROGRESS_DATA_DIR: directory,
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
    assert.equal((await put('x'.repeat(2 * 1024 * 1024), '"empty"')).status, 413);
    const results = await Promise.all([put(workspace, '"empty"'), put(workspace, '"empty"')]);
    assert.deepEqual(results.map(r => r.status).sort(), [204, 412]);
    const revision = results.find(r => r.ok).headers.get('ETag');

    await stop();
    base = await start(true);
    assert.equal((await fetch(base + '/')).status, 404);
    const restored = await read();
    assert.equal(restored.headers.get('ETag'), revision);
    assert.equal(restored.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await restored.json(), workspace);
  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true });
  }
});
