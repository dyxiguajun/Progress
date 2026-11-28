import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { portableWorkspace } from '../src/core/packages';
import { createHostedCodex } from './codex';
import { assertWorkspace } from '../src/core/validation';

const maxBytes = 2 * 1024 * 1024;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest();
const token = (process.env.PROGRESS_TOKEN_FILE
  ? readFileSync(process.env.PROGRESS_TOKEN_FILE, 'utf8').trim()
  : process.env.PROGRESS_TOKEN) ?? '';
if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Set PROGRESS_TOKEN to 32 random bytes encoded as lowercase hex.');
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
const codex = process.env.PROGRESS_CODEX === '1' ? createHostedCodex() : undefined;

function readWorkspace() {
  try { return readFileSync(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

function version(bytes: Buffer | undefined) {
  return `"${bytes ? hash(bytes).toString('hex') : 'empty'}"`;
}

function error(res: ServerResponse, status: number, code: string) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: code }));
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let length = 0;
  // Preserve the response stream when an oversized chunk is rejected.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBytes) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; script-src 'self' 'unsafe-eval'");
  const path = (req.url ?? '').split('?')[0];
  if (path === '/api/v1/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ service: 'progress', api: 1, ...(codex ? { codex: true, ...(tailnetCodexAccess(req) ? { codexAccess: 'tailnet' } : {}) } : {}) }));
    return;
  }

  if (codex && path.startsWith('/api/v1/codex/')) {
    if (!tailnetCodexAccess(req) && !timingSafeEqual(credential, hash(req.headers.authorization ?? ''))) return error(res, 401, 'unauthorized');
    await codex.handle(req, res, path.slice('/api/v1/codex/'.length));
    return;
  }

  if (path === '/api/v1/workspace') {
    if (!timingSafeEqual(credential, hash(req.headers.authorization ?? ''))) return error(res, 401, 'unauthorized');
    if (req.method === 'GET' || req.method === 'HEAD') {
      const bytes = readWorkspace();
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: version(bytes) }).end(req.method === 'HEAD' ? undefined : bytes ?? 'null');
      return;
    }
    if (req.method !== 'PUT') {
      res.setHeader('Allow', 'GET, HEAD, PUT');
      return error(res, 405, 'method_not_allowed');
    }
    if (!req.headers['if-match']) return error(res, 428, 'revision_required');
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return error(res, 415, 'unsupported_media_type');
    const text = Number(req.headers['content-length']) > maxBytes ? undefined : await readBody(req);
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
    if (req.headers['if-match'] !== version(readWorkspace())) return error(res, 412, 'revision_changed');
    const temporary = `${file}.tmp`;
    try {
      writeFileSync(temporary, bytes, { mode: 0o600, flush: true });
      renameSync(temporary, file);
    } finally {
      try { unlinkSync(temporary); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    res.writeHead(204, { ETag: version(bytes) }).end();
    return;
  }

  if (!assets || (req.method !== 'GET' && req.method !== 'HEAD')) return error(res, 404, 'not_found');
  const asset = resolve(assets, '.' + (path === '/' ? '/index.html' : path));
  const type = Object.hasOwn(types, extname(asset)) ? types[extname(asset)] : undefined;
  if (!asset.startsWith(assets + sep) || !type || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(path === '/' ? '/index.html' : path)) {
    return error(res, 404, 'not_found');
  }
  try {
    const bytes = readFileSync(asset);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length }).end(req.method === 'HEAD' ? undefined : bytes);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return error(res, 404, 'not_found');
    throw cause;
  }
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

if (codex) for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { codex.stop(); server.close(); });
