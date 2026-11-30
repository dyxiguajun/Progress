import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { error, json, readBody } from './http';

type Role = 'admin' | 'member';
type Provider = 'google' | 'github';
type User = { id: string; username: string; role: Role; email: string | null; emailVerified: boolean };
type UserRow = { id: string; username: string; role: Role; password_hash: string; enabled: number; email: string | null; email_verified: number };
type OAuthProfile = { subject: string; email: string | null; verified: boolean; username: string };
type OAuthState = { provider: Provider; mode: 'login' | 'bind'; userId?: string; expires: number };
const sessionCookie = '__Host-progress_session';
const sessionSeconds = 12 * 60 * 60;
const loginWindow = 15 * 60 * 1000;
const stateSeconds = 10 * 60;
const userLimit = 100;
const usernamePattern = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const emailPattern = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{1,24}$/;
const passwordPattern = /^[a-f0-9]{32}:[a-f0-9]{128}$/;
const dummy = [randomBytes(16).toString('hex'), randomBytes(64).toString('hex')].join(':');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const newId = (size = 16) => randomBytes(size).toString('hex');
const publicUser = ({ id, username, role }: User): Pick<User, 'id' | 'username' | 'role'> => ({ id, username, role });
const rowUser = (row: UserRow): User => ({ id: row.id, username: row.username, role: row.role, email: row.email, emailVerified: !!row.email_verified });
const name = (s: unknown) => typeof s === 'string' ? s.trim().toLowerCase() : '';
const mail = (s: unknown) => { const value = name(s); return emailPattern.test(value) ? value : ''; };
const validPassword = (s: unknown): s is string => typeof s === 'string' && s.length >= 8 && Buffer.byteLength(s) <= 128;
const clientIp = (req: IncomingMessage) => {
  const header = req.headers['cf-connecting-ip'];
  return typeof header === 'string' && isIP(header) ? header : req.socket.remoteAddress ?? 'unknown';
};

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, Buffer.from(salt, 'hex'), 64, (error, key) => error ? reject(error) : resolve(key)));
}

export function createAccounts(dataDir: string, originValue: string) {
  const origin = new URL(originValue);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('Configure the exact HTTPS PROGRESS_ACCOUNTS_ORIGIN.');
  const dir = join(dataDir, 'accounts');
  const workspaces = join(dir, 'workspaces');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(workspaces, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'accounts.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','member')),
      password_hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      email TEXT, email_verified INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS identities (
      provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (provider, subject)
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
    CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
  `);
  const columns = db.prepare("SELECT name FROM pragma_table_info('users')").all() as { name: string }[];
  if (!columns.some(column => column.name === 'email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  if (!columns.some(column => column.name === 'email_verified')) db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL');
  if (!db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
    const admin = name(process.env.PROGRESS_ADMIN_USERNAME);
    const hashFile = process.env.PROGRESS_ADMIN_PASSWORD_HASH_FILE;
    const hash = hashFile ? readFileSync(hashFile, 'utf8').trim() : '';
    if (!usernamePattern.test(admin) || !passwordPattern.test(hash)) throw new Error('Configure the first administrator and a private bootstrap password hash file.');
    db.prepare("INSERT INTO users (id, username, role, password_hash) VALUES (?, ?, 'admin', ?)").run(newId(), admin, hash);
  }

  const providers: Record<Provider, { clientId: string; secret: string } | undefined> = {
    google: process.env.PROGRESS_GOOGLE_CLIENT_ID && process.env.PROGRESS_GOOGLE_CLIENT_SECRET
      ? { clientId: process.env.PROGRESS_GOOGLE_CLIENT_ID, secret: process.env.PROGRESS_GOOGLE_CLIENT_SECRET } : undefined,
    github: process.env.PROGRESS_GITHUB_CLIENT_ID && process.env.PROGRESS_GITHUB_CLIENT_SECRET
      ? { clientId: process.env.PROGRESS_GITHUB_CLIENT_ID, secret: process.env.PROGRESS_GITHUB_CLIENT_SECRET } : undefined,
  };
  const byName = db.prepare('SELECT * FROM users WHERE username=?');
  const byEmail = db.prepare('SELECT * FROM users WHERE email=?');
  const byId = db.prepare('SELECT * FROM users WHERE id=?');
  const identityOwner = db.prepare('SELECT user_id FROM identities WHERE provider=? AND subject=?');
  const identityList = db.prepare('SELECT provider FROM identities WHERE user_id=? ORDER BY provider');
  const sessionUser = db.prepare('SELECT users.id, users.username, users.role, users.email, users.email_verified FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=? AND expires>? AND enabled=1');
  const deleteSessions = db.prepare('DELETE FROM sessions WHERE user_id=?');
  const attempts = new Map<string, { count: number; until: number }>();
  const states = new Map<string, OAuthState>();
  let passwordJobs = 0;

  const selfView = (row: UserRow) => ({ ...rowUser(row), identities: (identityList.all(row.id) as { provider: string }[]).map(identity => identity.provider) });

  function cookie(req: IncomingMessage) {
    const value = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(sessionCookie + '='))?.split('=')[1];
    return value && /^[a-f0-9]{64}$/.test(value) ? sha(value) : undefined;
  }
  function user(req: IncomingMessage): User | undefined {
    const token = cookie(req);
    const row = token ? sessionUser.get(token, Date.now()) as UserRow | undefined : undefined;
    return row ? rowUser(row) : undefined;
  }
  function self(req: IncomingMessage) {
    const token = cookie(req);
    const row = token ? sessionUser.get(token, Date.now()) as UserRow | undefined : undefined;
    return row ? selfView(row) : undefined;
  }
  function setCookie(res: ServerResponse, value: string, seconds: number) {
    res.setHeader('Set-Cookie', `${sessionCookie}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`);
  }
  function startSession(res: ServerResponse, userId: string) {
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    const session = newId(32);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(session), userId, Date.now() + sessionSeconds * 1000);
    setCookie(res, session, sessionSeconds);
  }
  function trustedMutation(req: IncomingMessage) {
    return req.headers.origin === origin.origin && req.headers['x-forwarded-proto'] !== 'http' && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin');
  }
  function takeAttempts(keys: string[], limits: number[]) {
    const now = Date.now();
    if (attempts.size >= 4096) for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    if (attempts.size >= 4096) return false;
    const buckets = keys.map(key => {
      const previous = attempts.get(key);
      return previous && previous.until > now ? previous : { count: 0, until: now + loginWindow };
    });
    if (buckets.some((bucket, i) => bucket.count >= limits[i])) return false;
    keys.forEach((key, i) => { const entry = buckets[i]; entry.count++; attempts.set(key, entry); });
    return true;
  }
  async function passwordHash(password: string, salt = newId()) {
    passwordJobs++;
    try { return `${salt}:${(await derive(password, salt)).toString('hex')}`; }
    finally { passwordJobs--; }
  }
  async function verify(password: string, stored: string) {
    const computed = await passwordHash(password, stored.split(':')[0]);
    return timingSafeEqual(Buffer.from(computed), Buffer.from(stored));
  }
  async function payload(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return;
    try {
      const text = await readBody(req, 4096);
      const value = text === undefined ? undefined : JSON.parse(text);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
    } catch { return undefined; }
  }
  function invalidateChangedUser(target: UserRow, updates: { hash?: string; enabled?: boolean }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE users SET password_hash=?, enabled=? WHERE id=?').run(updates.hash ?? target.password_hash, Number(updates.enabled ?? !!target.enabled), target.id);
      deleteSessions.run(target.id);
      db.exec('COMMIT');
    } catch (cause) {
      db.exec('ROLLBACK');
      throw cause;
    }
  }
  function createUser(username: string, password: string, email: string | null, verified: boolean) {
    const id = newId();
    db.prepare("INSERT INTO users (id, username, role, password_hash, email, email_verified) VALUES (?, ?, 'member', ?, ?, ?)")
      .run(id, username, password, email, Number(verified));
    return id;
  }
  function userCount() {
    return Number(db.prepare('SELECT count(*) AS n FROM users').get()?.n);
  }

  // OAuth helpers. State records are single-use and live only in memory.
  const redirect = (res: ServerResponse, location: string) => res.writeHead(302, { Location: location }).end();
  const callbackUrl = (provider: Provider) => `${origin.origin}/api/v1/auth/oauth/${provider}/callback`;
  function authorizeUrl(provider: Provider, state: string) {
    const config = providers[provider]!;
    if (provider === 'google') return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: config.clientId, redirect_uri: callbackUrl(provider), response_type: 'code',
      scope: 'openid email profile', state,
    });
    return 'https://github.com/login/oauth/authorize?' + new URLSearchParams({
      client_id: config.clientId, redirect_uri: callbackUrl(provider), scope: 'read:user user:email', state,
    });
  }
  async function fetchJson(url: string, init?: RequestInit) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`OAuth request failed with ${response.status}`);
    return response.json();
  }
  async function oauthProfile(provider: Provider, code: string): Promise<OAuthProfile> {
    const config = providers[provider]!;
    if (provider === 'google') {
      const token = await fetchJson('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.secret, redirect_uri: callbackUrl(provider), grant_type: 'authorization_code' }),
      }) as { access_token?: string };
      if (!token.access_token) throw new Error('Missing Google access token');
      const profile = await fetchJson('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` } }) as
        { sub?: string; email?: string; email_verified?: boolean; preferred_username?: string; name?: string };
      if (!profile.sub) throw new Error('Missing Google subject');
      const email = mail(profile.email);
      return { subject: profile.sub, email: email || null, verified: !!profile.email_verified && !!email,
        username: name(profile.preferred_username ?? profile.name ?? email.split('@')[0] ?? '') };
    }
    const token = await fetchJson('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.secret, code, redirect_uri: callbackUrl(provider) }),
    }) as { access_token?: string };
    if (!token.access_token) throw new Error('Missing GitHub access token');
    const headers = { Authorization: `Bearer ${token.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'progress-accounts' };
    const profile = await fetchJson('https://api.github.com/user', { headers }) as { id?: number; login?: string; email?: string | null };
    if (profile.id === undefined) throw new Error('Missing GitHub subject');
    let email = mail(profile.email);
    let verified = false;
    if (!email) {
      const emails = await fetchJson('https://api.github.com/user/emails', { headers }) as { email: string; primary: boolean; verified: boolean }[];
      const chosen = emails.find(entry => entry.primary && entry.verified) ?? emails.find(entry => entry.verified);
      email = mail(chosen?.email);
      verified = !!chosen;
    } else verified = true;
    return { subject: String(profile.id), email: email || null, verified, username: name(profile.login ?? '') };
  }
  function freshUsername(base: string) {
    const clean = base.replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+/, '').replace(/[._-]+$/, '').slice(0, 24);
    const stem = clean.length >= 3 ? clean : 'user';
    let candidate = stem;
    while (byName.get(candidate)) candidate = `${stem}-${newId(3)}`;
    return candidate;
  }

  async function oauth(req: IncomingMessage, res: ServerResponse, provider: Provider, action: 'start' | 'callback') {
    if (!providers[provider]) return redirect(res, '/?auth_error=provider_unavailable');
    if (action === 'start') {
      const mode = new URL(req.url ?? '', origin.origin).searchParams.get('mode') === 'bind' ? 'bind' : 'login';
      const actor = user(req);
      if (mode === 'bind' && !actor) return redirect(res, '/?auth_error=unauthorized');
      const now = Date.now();
      for (const [key, entry] of states) if (entry.expires <= now) states.delete(key);
      if (states.size >= 1024) return redirect(res, '/?auth_error=retry_later');
      const state = newId(32);
      states.set(state, { provider, mode, userId: actor?.id, expires: now + stateSeconds * 1000 });
      return redirect(res, authorizeUrl(provider, state));
    }
    const query = new URL(req.url ?? '', origin.origin).searchParams;
    const state = states.get(query.get('state') ?? '');
    states.delete(query.get('state') ?? '');
    if (!state || state.provider !== provider || state.expires <= Date.now()) return redirect(res, '/?auth_error=oauth_state');
    const code = query.get('code') ?? '';
    if (!code) return redirect(res, '/?auth_error=oauth_failed');
    let profile: OAuthProfile;
    try { profile = await oauthProfile(provider, code); }
    catch { return redirect(res, '/?auth_error=oauth_failed'); }
    const owner = identityOwner.get(provider, profile.subject) as { user_id: string } | undefined;
    if (state.mode === 'bind') {
      const target = state.userId ? byId.get(state.userId) as UserRow | undefined : undefined;
      if (!target?.enabled) return redirect(res, '/?auth_error=unauthorized');
      if (owner && owner.user_id !== target.id) return redirect(res, '/?auth_error=identity_taken');
      if (!owner) db.prepare('INSERT INTO identities VALUES (?, ?, ?)').run(provider, profile.subject, target.id);
      return redirect(res, `/?bound=${provider}`);
    }
    if (owner) {
      const record = byId.get(owner.user_id) as UserRow | undefined;
      if (!record?.enabled) return redirect(res, '/?auth_error=invalid_login');
      startSession(res, record.id);
      return redirect(res, '/');
    }
    if (userCount() >= userLimit) return redirect(res, '/?auth_error=user_limit');
    const email = profile.email && !byEmail.get(profile.email) ? profile.email : null;
    const id = createUser(freshUsername(profile.username || profile.email?.split('@')[0] || ''), dummy, email, !!email && profile.verified);
    db.prepare('INSERT INTO identities VALUES (?, ?, ?)').run(provider, profile.subject, id);
    startSession(res, id);
    return redirect(res, '/');
  }

  async function handle(req: IncomingMessage, res: ServerResponse, path: string) {
    if (path === '/session' && req.method === 'GET') return json(res, 200, {
      enabled: true,
      providers: { google: !!providers.google, github: !!providers.github },
      user: self(req) ?? null,
    });
    const oauthRoute = /^\/oauth\/(google|github)\/(start|callback)$/.exec(path);
    if (oauthRoute && req.method === 'GET') return oauth(req, res, oauthRoute[1] as Provider, oauthRoute[2] as 'start' | 'callback');
    if (req.method !== 'GET' && !trustedMutation(req)) return error(res, 403, 'origin_rejected');
    if (path === '/register' && req.method === 'POST') {
      const body = await payload(req);
      const username = name(body?.username);
      const email = mail(body?.email);
      const password = body?.password;
      if (!usernamePattern.test(username) || !email || !validPassword(password)) return error(res, 422, 'invalid_user');
      if (passwordJobs >= 4 || !takeAttempts(['register:' + clientIp(req)], [10])) {
        res.setHeader('Retry-After', loginWindow / 1000);
        return error(res, 429, 'retry_later');
      }
      if (byName.get(username)) return error(res, 409, 'user_exists');
      if (byEmail.get(email)) return error(res, 409, 'email_exists');
      if (userCount() >= userLimit) return error(res, 409, 'user_limit');
      const hash = await passwordHash(password);
      let id: string;
      try { id = createUser(username, hash, email, false); }
      catch { return error(res, 409, 'user_exists'); }
      startSession(res, id);
      return json(res, 201, { enabled: true, user: { id, username, role: 'member', email, emailVerified: false, identities: [] } });
    }
    if (path === '/login' && req.method === 'POST') {
      const body = await payload(req);
      const identifier = name(body?.username);
      const password = body?.password;
      if (!(usernamePattern.test(identifier) || emailPattern.test(identifier)) || typeof password !== 'string' || !password.length || Buffer.byteLength(password) > 128) {
        return error(res, 401, 'invalid_login');
      }
      const ip = clientIp(req);
      if (passwordJobs >= 4 || !takeAttempts(['ip:' + ip, 'user:' + ip + ':' + identifier], [30, 8])) {
        res.setHeader('Retry-After', loginWindow / 1000);
        return error(res, 429, 'retry_later');
      }
      const record = ((usernamePattern.test(identifier) ? byName.get(identifier) : undefined)
        ?? (emailPattern.test(identifier) ? byEmail.get(identifier) : undefined)) as UserRow | undefined;
      const ok = await verify(password, record?.password_hash ?? dummy);
      // The password or enabled state may have changed while scrypt was running.
      const current = record && byId.get(record.id) as UserRow | undefined;
      if (!ok || !current?.enabled || current.password_hash !== record?.password_hash) return error(res, 401, 'invalid_login');
      attempts.delete('user:' + ip + ':' + identifier);
      const old = cookie(req);
      if (old) db.prepare('DELETE FROM sessions WHERE token=?').run(old);
      startSession(res, current.id);
      return json(res, 200, { enabled: true, user: selfView(current) });
    }
    if (path === '/logout' && req.method === 'POST') {
      const token = cookie(req);
      if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
      setCookie(res, '', 0);
      return res.writeHead(204).end();
    }
    const actor = user(req);
    if (!actor) return error(res, 401, 'unauthorized');
    if (path === '/password' && req.method === 'PATCH') {
      const body = await payload(req);
      const oldPassword = body?.currentPassword;
      const nextPassword = body?.password;
      if (!validPassword(nextPassword) || typeof oldPassword !== 'string' || !oldPassword.length || Buffer.byteLength(oldPassword) > 128) {
        return error(res, 422, 'invalid_password');
      }
      if (passwordJobs >= 4 || !takeAttempts(['password:' + actor.id], [8])) return error(res, 429, 'retry_later');
      const record = byId.get(actor.id) as UserRow;
      if (!(await verify(oldPassword, record.password_hash))) return error(res, 401, 'invalid_login');
      const hash = await passwordHash(nextPassword);
      const current = byId.get(actor.id) as UserRow;
      if (!user(req) || current.password_hash !== record.password_hash) return error(res, 401, 'unauthorized');
      invalidateChangedUser(current, { hash });
      setCookie(res, '', 0);
      return res.writeHead(204).end();
    }
    if (actor.role !== 'admin') return error(res, 403, 'admin_required');
    if (path === '/users' && req.method === 'GET') {
      const users = db.prepare('SELECT id, username, role, enabled FROM users ORDER BY role, username').all() as (UserRow)[];
      return json(res, 200, { users: users.map(record => ({ ...publicUser(rowUser(record)), enabled: !!record.enabled })) });
    }
    if (path === '/users' && req.method === 'POST') {
      const body = await payload(req);
      const username = name(body?.username);
      const password = body?.password;
      if (!usernamePattern.test(username) || !validPassword(password)) return error(res, 422, 'invalid_user');
      if (passwordJobs >= 4) return error(res, 429, 'retry_later');
      const hash = await passwordHash(password);
      if (!user(req)) return error(res, 401, 'unauthorized');
      if (byName.get(username)) return error(res, 409, 'user_exists');
      if (userCount() >= userLimit) return error(res, 409, 'user_limit');
      const id = createUser(username, hash, null, false);
      return json(res, 201, { id, username, role: 'member', enabled: true });
    }
    const targetId = /^\/users\/([a-f0-9]{32})$/.exec(path)?.[1];
    if (targetId && req.method === 'PATCH') {
      const body = await payload(req);
      const password = body?.password;
      const enabled = body?.enabled;
      if (typeof enabled !== 'boolean' && !validPassword(password) ||
          enabled !== undefined && typeof enabled !== 'boolean' || password !== undefined && !validPassword(password)) {
        return error(res, 422, 'invalid_user');
      }
      if (passwordJobs >= 4) return error(res, 429, 'retry_later');
      const hash = typeof password === 'string' ? await passwordHash(password) : undefined;
      if (!user(req)) return error(res, 401, 'unauthorized');
      const target = byId.get(targetId) as UserRow | undefined;
      if (!target) return error(res, 404, 'not_found');
      if (target.role === 'admin') return error(res, 403, 'protected_admin');
      invalidateChangedUser(target, { hash, enabled: typeof enabled === 'boolean' ? enabled : undefined });
      return res.writeHead(204).end();
    }
    return error(res, 404, 'not_found');
  }
  const enabledUsers = db.prepare('SELECT id FROM users WHERE enabled=1');
  return { handle, user, trustedMutation, origin,
    enabledAccountIds: () => (enabledUsers.all() as { id: string }[]).map(row => row.id),
    workspaceFile: (owner: User) => join(workspaces, owner.id + '.json'), close: () => db.close() };
}
