import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, cp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';

test('the gallery and font credits are public, unrelated JSON and TXT stay private', { timeout: 10000 }, async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'progress-art-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'dist/xigua-art');
  await mkdir(dir, { recursive: true });
  await cp('public/xigua-art', dir, { recursive: true });
  for (const ext of ['txt', 'json']) await writeFile(join(dir, `unlisted.${ext}`), 'not served');
  const server = spawn(process.execPath, [resolve('server-dist/index.js')], { cwd,
    env: { PROGRESS_TOKEN: randomBytes(32).toString('hex'), HOST: '127.0.0.1', PORT: '0' } });
  t.after(async () => {
    if (server.exitCode !== null) return;
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  });
  const [ready] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => { throw new Error(`Server exited: ${code}`); })
  ]);
  const port = /port: (\d+)/.exec(ready.toString())?.[1];
  assert.ok(port);
  const get = path => fetch(`http://127.0.0.1:${port}/xigua-art/${path}`);
  const data = await get('catalogue.json');
  assert.ok(data.ok);
  const { items } = await data.json();
  assert.ok(items.length >= 2);
  for (const file of ['noto/OFL.txt', 'Inter-OFL.txt', items[0].key + '.webp']) assert.ok((await get(file)).ok);
  for (const ext of ['txt', 'json']) assert.equal((await get(`unlisted.${ext}`)).status, 404);
});
