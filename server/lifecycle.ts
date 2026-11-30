import { mkdirSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyLifecycle, LifecycleError, newLifecycleBook, refreshLifecycle, type LifecycleBook } from '../src/core/lifecycle';
import { error, json, readBody } from './http';

type Account = { id: string };
type Access = {
  user(req: IncomingMessage): Account | undefined;
  trustedMutation(req: IncomingMessage): boolean;
  enabledAccountIds(): string[];
};

export function createHostedLifecycle(dataDir: string, accounts: Access) {
  const dir = join(dataDir, 'lifecycle');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'lifecycle.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS lifecycle_books (
      owner TEXT PRIMARY KEY NOT NULL,
      document TEXT NOT NULL
    );
  `);
  const get = db.prepare('SELECT document FROM lifecycle_books WHERE owner = ?');
  const put = db.prepare('INSERT INTO lifecycle_books (owner, document) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET document = excluded.document');
  const owners = db.prepare('SELECT owner FROM lifecycle_books');
  let pendingWrites = 0;

  function load(id: string): LifecycleBook {
    const row = get.get(id) as { document: string } | undefined;
    if (!row) return newLifecycleBook();
    const book = JSON.parse(row.document) as LifecycleBook;
    if (book.schema !== 1) throw new Error('Unsupported lifecycle data version.');
    return book;
  }

  function store(id: string, book: LifecycleBook) {
    put.run(id, JSON.stringify(book));
  }

  function scan() {
    const now = new Date();
    const enabled = new Set(accounts.enabledAccountIds());
    for (const { owner } of owners.all() as { owner: string }[]) {
      if (!enabled.has(owner)) continue;
      try {
        const book = load(owner);
        if (refreshLifecycle(book, now)) store(owner, book);
      } catch {
        console.error('Progress lifecycle reminder scan could not update an account.');
      }
    }
  }

  scan();
  const timer = setInterval(() => {
    try { scan(); }
    catch { console.error('Progress lifecycle reminder scan could not run.'); }
  }, 60_000);
  timer.unref();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'private, no-store, no-transform');
    res.setHeader('Vary', 'Cookie, X-Progress-Account');
    const owner = accounts.user(req);
    if (!owner) return error(res, 401, 'unauthorized');
    if (req.headers['x-progress-account'] !== owner.id) return error(res, 403, 'account_changed');

    if (req.method === 'GET') {
      const book = load(owner.id);
      if (refreshLifecycle(book, new Date())) store(owner.id, book);
      return json(res, 200, book);
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return error(res, 405, 'method_not_allowed');
    }
    if (!accounts.trustedMutation(req)) return error(res, 403, 'origin_rejected');
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return error(res, 415, 'unsupported_media_type');
    if (pendingWrites >= 6) return error(res, 429, 'retry_later');
    pendingWrites++;
    try {
      const body = await readBody(req, 2 * 1024 * 1024);
      if (body === undefined) {
        res.setHeader('Connection', 'close');
        return error(res, 413, 'lifecycle_too_large');
      }
      let request: { revision?: unknown; command?: unknown };
      try { request = JSON.parse(body); }
      catch { return error(res, 422, 'invalid_lifecycle'); }
      if (!request || !Number.isSafeInteger(request.revision)) return error(res, 428, 'revision_required');
      // The session can change while the body is streaming. The remaining write is synchronous.
      if (accounts.user(req)?.id !== owner.id) return error(res, 401, 'unauthorized');
      const book = load(owner.id);
      if (book.revision !== request.revision) return error(res, 409, 'revision_changed');
      try { applyLifecycle(book, request.command, new Date()); }
      catch (cause) {
        if (cause instanceof LifecycleError) return json(res, 422, { error: cause.code, message: cause.message });
        throw cause;
      }
      store(owner.id, book);
      return json(res, 200, book);
    } finally {
      pendingWrites--;
    }
  }

  return { handle, close: () => { clearInterval(timer); db.close(); } };
}
