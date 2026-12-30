import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { portableWorkspace } from '../src/core/packages';
import { createHostedCodex } from './codex';
import { createAccounts } from './accounts';
import { createHostedLifecycle } from './lifecycle';
import { createHostedTasks } from './tasks';
import { error, json, readBody } from './http';
import { assertWorkspace } from '../src/core/validation';

const maxBytes = 2 * 1024 * 1024;
const maxActiveWrites = 6;
let activeWrites = 0;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest();
const token = (process.env.PROGRESS_TOKEN_FILE
  ? readFileSync(process.env.PROGRESS_TOKEN_FILE, 'utf8').trim()
  : process.env.PROGRESS_TOKEN) ?? '';
const accountsOrigin = process.env.PROGRESS_ACCOUNTS_ORIGIN;
if (!accountsOrigin && !/^[a-f0-9]{64}$/.test(token)) throw new Error('Set PROGRESS_TOKEN to 32 random bytes encoded as lowercase hex.');
const credential = hash(`Bearer ${token}`);
const tailnetOwner = process.env.PROGRESS_CODEX_TAILNET_OWNER?.trim().toLowerCase();
const tailnetUrl = process.env.PROGRESS_CODEX_TAILNET_ORIGIN
  ? new URL(process.env.PROGRESS_CODEX_TAILNET_ORIGIN)
  : undefined;
if (Boolean(tailnetOwner) !== Boolean(tailnetUrl) ||
    tailnetUrl && (tailnetUrl.protocol !== 'https:' || !tailnetUrl.hostname.endsWith('.ts.net') ||
      tailnetUrl.href !== `${tailnetUrl.origin}/`)) {
  throw new Error('Configure a Tailscale owner and the exact HTTPS Serve origin together.');
}

// Only use this mode when the Docker host publishes the port to loopback and
// Tailscale Serve is the sole remote ingress. Serve strips client identity headers.
function tailnetCodexAccess(req: IncomingMessage) {
  const login = req.headers['tailscale-user-login'];
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  return Boolean(tailnetOwner && tailnetUrl && typeof login === 'string' &&
    login.toLowerCase() === tailnetOwner && req.headers.host === tailnetUrl.host &&
    req.headers['x-forwarded-proto'] === 'https' &&
    (!origin || origin === tailnetUrl.origin) &&
    (!site || site === 'same-origin' || site === 'none'));
}

const data = resolve(process.env.PROGRESS_DATA_DIR ?? '.progress-server');
const file = resolve(data, 'workspace.json');
const assets = process.env.PROGRESS_API_ONLY === '1' ? undefined : resolve('dist');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};
mkdirSync(data, { recursive: true, mode: 0o700 });
const tasksFile = process.env.PROGRESS_TASKS_CONFIG_FILE;
if (accountsOrigin && (tasksFile || process.env.PROGRESS_CODEX === '1')) throw new Error('Run account mode separately from private Codex and task integrations.');
const accounts = accountsOrigin ? createAccounts(data, accountsOrigin) : undefined;
const lifecycle = accounts ? createHostedLifecycle(data, accounts) : undefined;
const tasks = tasksFile ? createHostedTasks(tasksFile, data, token) : undefined;
const codex = process.env.PROGRESS_CODEX === '1' ? createHostedCodex() : undefined;

function readWorkspace(workspaceFile: string) {
  try { return readFileSync(workspaceFile); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

function version(bytes: Buffer | undefined) {
  return `"${bytes ? hash(bytes).toString('hex') : 'empty'}"`;
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; script-src 'self' 'unsafe-eval'");
  const path = (req.url ?? '').split('?')[0];
  if (accounts) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (req.headers['x-forwarded-proto'] === 'http') {
      return res.writeHead(308, { Location: accounts.origin.origin + (req.url?.startsWith('/') ? req.url : '/') }).end();
    }
  }
  if (path === '/api/v1/health' && req.method === 'GET') {
    json(res, 200, {
      service: 'progress', api: 1,
      ...(tasks ? { tasks: true } : {}),
      ...(codex ? { codex: true, ...(tailnetCodexAccess(req) ? { codexAccess: 'tailnet' } : {}) } : {})
    });
    return;
  }

  if (lifecycle && path === '/api/v1/lifecycle') {
    await lifecycle.handle(req, res);
    return;
  }

  if (accounts && path.startsWith('/api/v1/auth/')) {
    await accounts.handle(req, res, path.slice('/api/v1/auth'.length));
    return;
  }

  if (codex && path.startsWith('/api/v1/codex/')) {
    if (!tailnetCodexAccess(req) && !timingSafeEqual(credential, hash(req.headers.authorization ?? ''))) return error(res, 401, 'unauthorized');
    await codex.handle(req, res, path.slice('/api/v1/codex/'.length));
    return;
  }

  const tasksPath = '/api/v1/tasks';
  if (tasks && (path === tasksPath || path.startsWith(tasksPath + '/'))) {
    await tasks.handle(req, res, path.slice(tasksPath.length));
    return;
  }

  if (path === '/api/v1/workspace') {
    const owner = accounts?.user(req);
    if (accounts ? !owner : !timingSafeEqual(credential, hash(req.headers.authorization ?? ''))) return error(res, 401, 'unauthorized');
    if (accounts && req.headers['x-progress-account'] !== owner?.id) return error(res, 403, 'account_changed');
    const workspaceFile = accounts && owner ? accounts.workspaceFile(owner) : file;
    res.setHeader('Cache-Control', 'no-store, no-transform');
    if (req.method === 'GET' || req.method === 'HEAD') {
      const bytes = readWorkspace(workspaceFile);
      const revision = version(bytes);
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: revision, 'X-Progress-Revision': revision }).end(req.method === 'HEAD' ? undefined : bytes ?? 'null');
      return;
    }
    if (req.method !== 'PUT') {
      res.setHeader('Allow', 'GET, HEAD, PUT');
      return error(res, 405, 'method_not_allowed');
    }
    if (accounts && !accounts.trustedMutation(req)) return error(res, 403, 'origin_rejected');
    if (!req.headers['if-match']) return error(res, 428, 'revision_required');
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return error(res, 415, 'unsupported_media_type');
    if (activeWrites >= maxActiveWrites) {
      res.setHeader('Retry-After', '2');
      res.setHeader('Connection', 'close');
      return error(res, 429, 'retry_later');
    }
    activeWrites++;
    try { await saveWorkspace(req, res, workspaceFile, owner?.id); }
    finally { activeWrites--; }
    return;
  }

  if (accounts && path === '/' && req.method === 'GET') res.setHeader('X-Progress-Accounts', '1');
  if (!assets || (req.method !== 'GET' && req.method !== 'HEAD')) return error(res, 404, 'not_found');
  const asset = resolve(assets, '.' + (path === '/' ? '/index.html' : path));
  // Keep other JSON and text files outside the public asset allowlist.
  const type = path === '/xigua-art/catalogue.json' ? 'application/json; charset=utf-8'
    : path === '/xigua-art/noto/OFL.txt' || path === '/xigua-art/Inter-OFL.txt' ? 'text/plain; charset=utf-8'
    : Object.hasOwn(types, extname(asset)) ? types[extname(asset)] : undefined;
  if (!asset.startsWith(assets + sep) || !type || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(path === '/' ? '/index.html' : path)) {
    return error(res, 404, 'not_found');
  }
  try {
    const file = await open(asset, 'r');
    try {
      const stat = await file.stat({ bigint: true });
      if (!stat.isFile()) return error(res, 404, 'not_found');
      if (res.destroyed) return;
      if (accounts && asset === resolve(assets, 'index.html')) {
        const html = await file.readFile('utf8');
        const body = Buffer.from(html.replace('<head>', '<head><meta name="progress-accounts" content="1">'));
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      // Only static files already covered by the private cache policy may revalidate.
      if (/^\/(?:assets|xigua-art)\/[\w./-]+\.(?:js|css|woff2|webp)$/.test(path) || path === '/guest-motion.js') {
        const tag = `"${stat.size.toString(16)}-${stat.mtimeNs.toString(16)}-${stat.ino.toString(16)}"`;
        res.setHeader('Cache-Control', 'private, max-age=600');
        res.setHeader('ETag', 'W/' + tag);
        const condition = req.headers['if-none-match'];
        if (condition === '*' || condition?.split(',').some(item => item.trim().replace(/^W\//, '') === tag)) {
          return res.writeHead(304).end();
        }
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size.toString() });
      if (req.method === 'HEAD' || !stat.size) return res.end();
      // Bound memory per connection, respect slow readers and close on disconnect.
      await pipeline(file.createReadStream({ autoClose: false }), res);
    } finally {
      await file.close();
    }
  } catch (cause) {
    if (res.destroyed) return;
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((cause as NodeJS.ErrnoException).code ?? '')) {
      return error(res, 404, 'not_found');
    }
    throw cause;
  }
}

async function saveWorkspace(req: IncomingMessage, res: ServerResponse, workspaceFile: string, accountId?: string) {
  const text = await readBody(req, maxBytes);
  if (text === undefined) {
    res.setHeader('Connection', 'close');
    return error(res, 413, 'workspace_too_large');
  }
  let bytes: Buffer;
  try {
    const workspace: unknown = JSON.parse(text);
    assertWorkspace(workspace);
    bytes = Buffer.from(JSON.stringify(portableWorkspace(workspace)));
  } catch {
    return error(res, 422, 'invalid_workspace');
  }
  if (bytes.length > maxBytes) return error(res, 413, 'workspace_too_large');

  // One process owns the data directory. No await between checking and replacing.
  if (accounts && accounts.user(req)?.id !== accountId) return error(res, 401, 'unauthorized');
  if (req.headers['if-match'] !== version(readWorkspace(workspaceFile))) return error(res, 412, 'revision_changed');
  const temporary = `${workspaceFile}.tmp`;
  try {
    writeFileSync(temporary, bytes, { mode: 0o600, flush: true });
    renameSync(temporary, workspaceFile);
  } finally {
    try { unlinkSync(temporary); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  const revision = version(bytes);
  res.writeHead(204, { ETag: revision, 'X-Progress-Revision': revision }).end();
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000, connectionsCheckingInterval: 1_000 }, (req, res) => {
  void handle(req, res).catch(() => {
    if (!res.headersSent) error(res, 500, 'server_error');
    else res.destroy();
  });
});
server.maxConnections = 64;
server.setTimeout(15_000, (socket) => socket.destroy());
server.listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? '127.0.0.1', () => {
  console.log('Progress server ready', server.address());
});

if (tasks || codex || accounts) for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  codex?.stop();
  server.close(() => { tasks?.close(); lifecycle?.close(); accounts?.close(); });
});
