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
  let server;
  t.after(async () => {
    // Close the process before removing its working directory on Windows.
    if (server && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'exit');
      server.kill();
      await closed;
    }
    await rm(cwd, { recursive: true, force: true });
  });
  const dir = join(cwd, 'dist/xigua-art');
  await mkdir(dir, { recursive: true });
  await cp('public/xigua-art', dir, { recursive: true });
  for (const ext of ['txt', 'json']) await writeFile(join(dir, `unlisted.${ext}`), 'not served');
  server = spawn(process.execPath, [resolve('server-dist/index.js')], { cwd,
    env: { PROGRESS_TOKEN: randomBytes(32).toString('hex'), HOST: '127.0.0.1', PORT: '0' } });
  const [ready] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => { throw new Error(`Server exited: ${code}`); })
  ]);
  const port = /port: (\d+)/.exec(ready.toString())?.[1];
  assert.ok(port);
  const get = path => fetch(`http://127.0.0.1:${port}/xigua-art/${path}`);
  const file = join(dir, 'large.webp');
  const bytes = randomBytes(512 * 1024);
  await writeFile(file, bytes);
  const asset = `http://127.0.0.1:${port}/xigua-art/large.webp`;
  const head = await fetch(asset, { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(head.headers.get('cache-control'), 'private, max-age=600');
  const etag = head.headers.get('etag');
  assert.match(etag, /^W\/"/);
  assert.equal(await head.text(), '');
  const first = await fetch(asset);
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), bytes);
  for (const value of [etag, '*', `"other", ${etag.slice(2)}`]) {
    const hit = await fetch(asset, { headers: { 'If-None-Match': value } });
    assert.equal(hit.status, 304);
    assert.equal(hit.headers.get('etag'), etag);
    assert.equal(await hit.text(), '');
  }
  await writeFile(file, 'replacement');
  const changed = await fetch(asset, { headers: { 'If-None-Match': etag } });
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), 'replacement');
  await mkdir(join(dir, 'directory.webp'));
  assert.equal((await get('directory.webp')).status, 404);
  const data = await get('catalogue.json');
  assert.equal(data.headers.get('cache-control'), 'no-store');
  assert.equal(data.headers.get('etag'), null);
  assert.ok(data.ok);
  const { items } = await data.json();
  assert.ok(items.length >= 2);
  for (const file of ['noto/OFL.txt', 'Inter-OFL.txt', items[0].key + '.webp']) assert.ok((await get(file)).ok);
  for (const ext of ['txt', 'json']) assert.equal((await get(`unlisted.${ext}`)).status, 404);
});
