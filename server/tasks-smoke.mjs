import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('task reports persist, enforce permissions and serialize concurrent runs', { timeout: 20_000 }, async () => {
  const [reader, writer, otherWriter, workspaceToken] = Array.from({ length: 4 }, () => randomBytes(32).toString('hex'));
  const directory = await mkdtemp(join(tmpdir(), 'progress-tasks-'));
  const config = join(directory, 'tasks.json');
  const tasks = [{
    id: 'index', name: '索引分析', write_token: writer, stale_after: 60
  }, { id: 'other', name: '另一任务', write_token: otherWriter }];
  const path = '/api/v1/tasks';
  let child;
  let base;
  async function start(enabled) {
    child = spawn(process.execPath, ['server-dist/index.js'], {
      env: { ...process.env,
        HOST: '127.0.0.1', PORT: '0', PROGRESS_API_ONLY: '1',
        PROGRESS_DATA_DIR: directory, PROGRESS_TOKEN: workspaceToken, PROGRESS_TOKEN_FILE: '',
        PROGRESS_CODEX: '0', PROGRESS_TASKS_CONFIG_FILE: enabled ? config : ''
      },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    const [start] = await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(([code]) => { throw new Error(`Server exited: ${code}`); })
    ]);
    const port = start.toString().match(/port: (\d+)/)?.[1];
    assert.ok(port, start);
    base = 'http://127.0.0.1:' + port;
  }
  async function stop(signal = 'SIGTERM') {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, 'exit');
    child.kill(signal);
    await exit;
  }
  const get = (suffix = '/index', token = reader) =>
    fetch(base + path + suffix, { headers: { Authorization: 'Bearer ' + token } });
  const put = (body, token = writer, suffix = '/index/report') => fetch(base + path + suffix, {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const runA = randomUUID();
  const first = {
    run_id: runA, previous_run_id: null, sequence: 1,
    metrics: [{ id: 'processed', name: '已处理', kind: 'range', value: 3, max: 10, status: 'running', raw_log: 'dropped' }]
  };
  try {
    await writeFile(config, JSON.stringify({ read_token: reader, tasks }), { mode: 0o600 });
    await start(false);
    assert.equal((await get('')).status, 404);
    assert.equal((await (await fetch(base + '/api/v1/health')).json()).tasks, undefined);
    await stop();

    await start(true);
    assert.equal((await (await fetch(base + '/api/v1/health')).json()).tasks, true);
    assert.equal((await fetch(base + path)).status, 401);
    assert.equal((await get('', workspaceToken)).status, 401);
    assert.equal((await get('/index', writer)).status, 401);
    assert.equal((await get('/index/report', reader)).status, 401);
    assert.equal((await fetch(base + '/api/v1/workspace', { headers: { Authorization: 'Bearer ' + writer } })).status, 401);
    assert.deepEqual(await (await get('')).json(), { tasks: tasks.map(({ id, name }) => ({ id, name })) });
    assert.deepEqual(await (await get('/index')).json(), {
      id: 'index', name: '索引分析', run_id: null, sequence: null, received_at: null, metrics: []
    });
    assert.deepEqual(await (await get('/index/report', writer)).json(), { run_id: null, sequence: null });
    assert.equal((await put(first, otherWriter)).status, 401);
    assert.equal((await put(first, reader)).status, 401);
    assert.equal((await put({ ...first, metrics: [] })).status, 422);
    assert.equal((await put({ ...first, invalid: 'x'.repeat(128 * 1024) })).status, 413);
    assert.equal((await put({ ...first, previous_run_id: undefined })).status, 409);

    // The producer sends a report before any reader has to be online.
    assert.equal((await put(first)).status, 204);
    assert.equal((await put(first)).status, 204);
    const response = await get();
    const sample = await response.json();
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(sample.metrics[0].value, 3);
    assert.equal(sample.metrics[0].stale_after, 60);
    assert.equal(sample.metrics[0].observed_at, sample.received_at);
    assert.equal(sample.metrics[0].raw_log, undefined);
    assert.deepEqual(await (await get('/index/report', writer)).json(), { run_id: runA, sequence: 1 });

    const update = {
      ...first, previous_run_id: undefined, sequence: 2,
      metrics: [{ ...first.metrics[0], value: 10, status: 'completed' }]
    };
    assert.equal((await put({ ...first, metrics: update.metrics })).status, 409);
    assert.equal((await put(update)).status, 204);
    assert.equal((await put(first)).status, 409);
    const final = await (await get()).json();
    assert.equal(final.metrics[0].status, 'completed');

    await stop('SIGKILL');
    await start(true);
    assert.deepEqual(await (await get()).json(), final);
    assert.equal((await put(update)).status, 204);
    assert.deepEqual(await (await get()).json(), final);

    const next = { ...first, run_id: randomUUID(), previous_run_id: runA };
    const competing = { ...next, run_id: randomUUID() };
    const results = await Promise.all([put(next), put(competing)]);
    assert.deepEqual(results.map(result => result.status).sort(), [204, 409]);
    const winner = results[0].status === 204 ? next : competing;
    assert.equal((await (await get()).json()).run_id, winner.run_id);
    assert.equal((await put({ ...update, sequence: 3 })).status, 409);
    assert.equal((await put(first)).status, 409);
    assert.equal((await put(winner)).status, 204);
  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true });
  }
});
