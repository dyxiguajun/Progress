import { hashPassword as libraryHashPassword, verifyPassword as libraryVerifyPassword } from '@better-auth/utils/password';
import { createChallenge, randomInt, verifySolution, type Payload } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import isEmail from 'validator/lib/isEmail.js';
import { error, json, readBody } from './http';

type Role = 'admin' | 'member';
type Provider = 'google' | 'github';
type User = { id: string; username: string; role: Role; email: string | null; emailVerified: boolean };
type UserRow = { id: string; username: string; role: Role; password_hash: string; enabled: number; email: string | null; email_verified: number };
type OAuthState = { provider: Provider; browser: string; verifier: string; binding?: { userId: string; session: string }; expires: number };
const sessionCookie = '__Host-progress_session';
const oauthCookie = '__Host-progress_oauth';
const sessionSeconds = 12 * 60 * 60;
const loginWindow = 15 * 60 * 1000;
const stateSeconds = 10 * 60;
const userLimit = 100;
const usernamePattern = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const emailPattern = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{1,24}$/;
const passwordPattern = /^[a-f0-9]{32}:[a-f0-9]{128}$/;
const libraryHashPrefix = 'better-auth$';
const signupChallengeTTL = 5 * 60;
const dummy = [randomBytes(16).toString('hex'), randomBytes(64).toString('hex')].join(':');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const newId = (size = 16) => randomBytes(size).toString('hex');
const publicUser = ({ id, username, role }: User): Pick<User, 'id' | 'username' | 'role'> => ({ id, username, role });
const rowUser = (row: UserRow): User => ({ id: row.id, username: row.username, role: row.role, email: row.email, emailVerified: !!row.email_verified });
const name = (s: unknown) => typeof s === 'string' ? s.trim().toLowerCase() : '';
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
  const signupEnabled = process.env.PROGRESS_PUBLIC_SIGNUP === '1';
  const signupSecret = signupEnabled ? newId(32) : '';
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
    CREATE TABLE IF NOT EXISTS signup_proofs (nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL);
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

  function cookie(req: IncomingMessage, key = sessionCookie) {
    const value = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(key + '='))?.slice(key.length + 1);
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
    res.appendHeader('Set-Cookie', `${sessionCookie}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`);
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
  async function passwordJob<T>(run: () => Promise<T>) {
    passwordJobs++;
    try { return await run(); }
    finally { passwordJobs--; }
  }
  function passwordHash(password: string) {
    return passwordJob(async () => libraryHashPrefix + await libraryHashPassword(password));
  }
  async function verify(password: string, stored: string) {
    if (stored.startsWith(libraryHashPrefix)) return passwordJob(() => libraryVerifyPassword(stored.slice(libraryHashPrefix.length), password));
    if (!passwordPattern.test(stored)) return false;
    const [salt, hash] = stored.split(':');
    return passwordJob(async () => timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex')));
  }
  async function payload(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return;
    try {
      const text = await readBody(req, 4096);
      const value = text === undefined ? undefined : JSON.parse(text);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
    } catch { return undefined; }
  }
  const activeUsers = db.prepare('SELECT count(*) AS n FROM users WHERE enabled=1');
  const atCapacity = () => Number(activeUsers.get()?.n) >= userLimit;
  function transaction<T>(change: () => T) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      db.exec('COMMIT');
      return result;
    } catch (cause) {
      db.exec('ROLLBACK');
      throw cause;
    }
  }
  function invalidateChangedUser(target: UserRow, updates: { hash?: string; enabled?: boolean }) {
    return transaction(() => {
      if (updates.enabled && !target.enabled && atCapacity()) return false;
      db.prepare('UPDATE users SET password_hash=?, enabled=? WHERE id=?').run(updates.hash ?? target.password_hash, Number(updates.enabled ?? !!target.enabled), target.id);
      deleteSessions.run(target.id);
      return true;
    });
  }

  const signupKey = (req: IncomingMessage) => signupSecret + ':' + clientIp(req);
  const usedSignupProof = db.prepare('SELECT 1 FROM signup_proofs WHERE nonce=?');
  function signupLimited(res: ServerResponse) {
    res.setHeader('Retry-After', loginWindow / 1000);
    return error(res, 429, 'retry_later');
  }
  async function signupChallenge(req: IncomingMessage, res: ServerResponse) {
    if (!signupEnabled) return error(res, 403, 'registration_closed');
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return error(res, 403, 'origin_rejected');
    if (!takeAttempts(['signup-challenge:' + clientIp(req)], [20])) return signupLimited(res);
    const key = signupKey(req);
    return json(res, 200, await createChallenge({
      algorithm: 'PBKDF2/SHA-256', cost: 6000, counter: randomInt(64, 240), deriveKey,
      expiresAt: Math.floor(Date.now() / 1000) + signupChallengeTTL,
      hmacSignatureSecret: key, hmacKeySignatureSecret: key,
    }));
  }
  async function verifySignup(req: IncomingMessage, encoded: unknown) {
    if (typeof encoded !== 'string' || encoded.length > 2400) return;
    try {
      const { challenge, solution } = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as Payload;
      const { nonce, expiresAt } = challenge.parameters;
      if (typeof nonce !== 'string' || !Number.isSafeInteger(expiresAt) || usedSignupProof.get(nonce)) return;
      const key = signupKey(req);
      const result = await verifySolution({ challenge, solution, deriveKey, hmacSignatureSecret: key, hmacKeySignatureSecret: key });
      if (result.verified) return { nonce, expiresAt: expiresAt! };
    } catch { /* Treat malformed proof as a failed challenge. */ }
  }
  async function register(req: IncomingMessage, res: ServerResponse) {
    if (!signupEnabled) return error(res, 403, 'registration_closed');
    const body = await payload(req);
    const username = name(body?.username), password = body?.password;
    const email = username.length <= 254 && isEmail(username) ? username : null;
    if (!usernamePattern.test(username) && !email) return error(res, 422, 'invalid_signup_identifier');
    if (!validPassword(password)) return error(res, 422, 'invalid_signup_password');
    const alreadyRegistered = () => byName.get(username) || (email && byEmail.get(email));
    const occupied = email ? 'email_in_use' : 'user_exists';
    if (!takeAttempts(['signup:' + clientIp(req)], [8])) return signupLimited(res);
    const proof = await verifySignup(req, body?.proof);
    if (!proof) return error(res, 422, 'signup_verification_failed');
    if (alreadyRegistered()) return error(res, 409, occupied);
    if (atCapacity()) return error(res, 409, 'user_limit');
    if (passwordJobs >= 4) return signupLimited(res);
    const hash = await passwordHash(password);
    const result = transaction(() => {
      const now = Math.floor(Date.now() / 1000);
      if (proof.expiresAt <= now || usedSignupProof.get(proof.nonce)) return { error: 'signup_verification_failed' } as const;
      if (alreadyRegistered()) return { error: occupied } as const;
      if (atCapacity()) return { error: 'user_limit' } as const;
      db.prepare('DELETE FROM signup_proofs WHERE expires<=?').run(now);
      db.prepare('INSERT INTO signup_proofs VALUES (?, ?)').run(proof.nonce, proof.expiresAt);
      const id = newId();
      db.prepare("INSERT INTO users (id, username, role, password_hash, email) VALUES (?, ?, 'member', ?, ?)").run(id, username, hash, email);
      return { id } as const;
    });
    if (result.error) return error(res, result.error === 'signup_verification_failed' ? 422 : 409, result.error);
    const old = cookie(req);
    if (old) db.prepare('DELETE FROM sessions WHERE token=?').run(old);
    startSession(res, result.id);
    return json(res, 201, { enabled: true, user: selfView(byId.get(result.id) as UserRow) });
  }

  const redirect = (res: ServerResponse, location: string) => res.writeHead(302, { Location: location }).end();
  const callbackUrl = (provider: Provider) => `${origin.origin}/api/v1/auth/oauth/${provider}/callback`;
  function setOAuthCookie(res: ServerResponse, value: string, seconds: number) {
    // A top-level OAuth callback is cross-site. The login session stays SameSite=Strict.
    res.appendHeader('Set-Cookie', `${oauthCookie}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`);
  }
  function authorizeUrl(provider: Provider, state: string, verifier: string) {
    const config = providers[provider]!;
    const params = new URLSearchParams({
      client_id: config.clientId, redirect_uri: callbackUrl(provider), response_type: 'code',
      scope: provider === 'google' ? 'openid' : 'read:user', state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    });
    const endpoint = provider === 'google' ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://github.com/login/oauth/authorize';
    return endpoint + '?' + params;
  }
  async function fetchJson(url: string, init?: RequestInit) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`OAuth request failed with ${response.status}`);
    return response.json();
  }
  async function oauthSubject(provider: Provider, code: string, verifier: string) {
    const config = providers[provider]!;
    const google = provider === 'google';
    const token = await fetchJson(google ? 'https://oauth2.googleapis.com/token' : 'https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        code, client_id: config.clientId, client_secret: config.secret, redirect_uri: callbackUrl(provider),
        grant_type: 'authorization_code', code_verifier: verifier,
      }),
    }) as { access_token?: string };
    if (!token.access_token) throw new Error('Missing OAuth access token');
    const headers = { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json', 'User-Agent': 'progress-accounts' };
    const profile = await fetchJson(google ? 'https://openidconnect.googleapis.com/v1/userinfo' : 'https://api.github.com/user', { headers }) as
      { sub?: string; id?: number };
    const subject = google ? profile.sub : Number.isSafeInteger(profile.id) ? String(profile.id) : undefined;
    if (!subject) throw new Error('Missing OAuth subject');
    return subject;
  }
  function validBinding(binding: NonNullable<OAuthState['binding']>) {
    return (sessionUser.get(binding.session, Date.now()) as UserRow | undefined)?.id === binding.userId;
  }

  async function oauth(req: IncomingMessage, res: ServerResponse, provider: Provider, action: 'start' | 'callback') {
    if (!providers[provider]) return redirect(res, '/?auth_error=provider_unavailable');
    const query = new URL(req.url ?? '', origin.origin).searchParams;
    if (action === 'start') {
      const bind = query.get('mode') === 'bind';
      const session = bind ? cookie(req) : undefined;
      const actor = session ? user(req) : undefined;
      if (bind && (!actor || !session)) return redirect(res, '/?auth_error=unauthorized');
      const now = Date.now();
      for (const [key, entry] of states) if (entry.expires <= now) states.delete(key);
      if (states.size >= 1024 || !takeAttempts(['oauth:' + clientIp(req)], [20])) return redirect(res, '/?auth_error=retry_later');
      const state = newId(32);
      const browser = newId(32);
      const verifier = randomBytes(32).toString('base64url');
      states.set(state, {
        provider, browser: sha(browser), verifier, expires: now + stateSeconds * 1000,
        ...(actor && session ? { binding: { userId: actor.id, session } } : {}),
      });
      setOAuthCookie(res, browser, stateSeconds);
      return redirect(res, authorizeUrl(provider, state, verifier));
    }
    const stateId = query.get('state') ?? '';
    const state = states.get(stateId);
    if (!state || state.provider !== provider || state.expires <= Date.now() || state.browser !== cookie(req, oauthCookie)) {
      return redirect(res, '/?auth_error=oauth_state');
    }
    states.delete(stateId);
    setOAuthCookie(res, '', 0);
    const code = query.get('code');
    if (!code) return redirect(res, '/?auth_error=oauth_failed');
    if (state.binding && !validBinding(state.binding)) return redirect(res, '/?auth_error=unauthorized');
    let subject: string;
    try { subject = await oauthSubject(provider, code, state.verifier); }
    catch { return redirect(res, '/?auth_error=oauth_failed'); }
    const owner = identityOwner.get(provider, subject) as { user_id: string } | undefined;
    if (state.binding) {
      if (!validBinding(state.binding)) return redirect(res, '/?auth_error=unauthorized');
      const target = state.binding.userId;
      if (owner && owner.user_id !== target) return redirect(res, '/?auth_error=identity_taken');
      if (!owner) db.prepare('INSERT INTO identities VALUES (?, ?, ?)').run(provider, subject, target);
      return redirect(res, `/?bound=${provider}`);
    }
    if (!owner) return redirect(res, '/?auth_error=identity_unlinked');
    const record = byId.get(owner.user_id) as UserRow | undefined;
    if (!record?.enabled) return redirect(res, '/?auth_error=invalid_login');
    const old = cookie(req);
    if (old) db.prepare('DELETE FROM sessions WHERE token=?').run(old);
    startSession(res, record.id);
    return redirect(res, '/');
  }

  async function handle(req: IncomingMessage, res: ServerResponse, path: string) {
    if (path === '/session' && req.method === 'GET') return json(res, 200, {
      enabled: true,
      ...(signupEnabled && { registration: true }),
      providers: { google: !!providers.google, github: !!providers.github },
      user: self(req) ?? null,
    });
    const oauthRoute = /^\/oauth\/(google|github)\/(start|callback)$/.exec(path);
    if (oauthRoute && req.method === 'GET') return oauth(req, res, oauthRoute[1] as Provider, oauthRoute[2] as 'start' | 'callback');
    if (path === '/register/challenge' && req.method === 'GET') return signupChallenge(req, res);
    if (req.method !== 'GET' && !trustedMutation(req)) return error(res, 403, 'origin_rejected');
    if (path === '/register' && req.method === 'POST') return register(req, res);
    if (path === '/login' && req.method === 'POST') {
      const body = await payload(req);
      const identifier = name(body?.username);
      const password = body?.password;
      const isUsername = usernamePattern.test(identifier);
      if (!(isUsername || emailPattern.test(identifier) || (identifier.length <= 254 && isEmail(identifier))) || typeof password !== 'string' || !password.length || Buffer.byteLength(password) > 128) {
        return error(res, 401, 'invalid_login');
      }
      const ip = clientIp(req);
      const record = (isUsername ? byName.get(identifier) : byEmail.get(identifier)) as UserRow | undefined;
      const userBucket = 'user:' + ip + ':' + (record?.id ?? identifier);
      if (passwordJobs >= 4 || !takeAttempts(['ip:' + ip, userBucket], [30, 8])) {
        res.setHeader('Retry-After', loginWindow / 1000);
        return error(res, 429, 'retry_later');
      }
      const ok = await verify(password, record?.password_hash ?? dummy);
      // The password or enabled state may have changed while scrypt was running.
      const current = record && byId.get(record.id) as UserRow | undefined;
      if (!ok || !current?.enabled || current.password_hash !== record?.password_hash) return error(res, 401, 'invalid_login');
      attempts.delete(userBucket);
      const old = cookie(req);
      if (old) db.prepare('DELETE FROM sessions WHERE token=?').run(old);
      startSession(res, current.id);
      return json(res, 200, { enabled: true, user: selfView(current) });
    }
    if (path === '/logout' && req.method === 'POST') {
      const expectedAccount = req.headers['x-progress-account'];
      const signedIn = user(req);
      if (expectedAccount && signedIn && expectedAccount !== signedIn.id) return error(res, 409, 'account_changed');
      const token = cookie(req);
      if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
      setCookie(res, '', 0);
      setOAuthCookie(res, '', 0);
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
      if (user(req)?.role !== 'admin') return error(res, 401, 'unauthorized');
      const result = transaction(() => {
        if (byName.get(username)) return { error: 'user_exists' } as const;
        if (atCapacity()) return { error: 'user_limit' } as const;
        const id = newId();
        db.prepare("INSERT INTO users (id, username, role, password_hash) VALUES (?, ?, 'member', ?)").run(id, username, hash);
        return { id, username, role: 'member', enabled: true } as const;
      });
      if (result.error) return error(res, 409, result.error);
      return json(res, 201, result);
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
      if (user(req)?.role !== 'admin') return error(res, 401, 'unauthorized');
      const target = byId.get(targetId) as UserRow | undefined;
      if (!target) return error(res, 404, 'not_found');
      if (target.role === 'admin') return error(res, 403, 'protected_admin');
      if (!invalidateChangedUser(target, { hash, enabled: typeof enabled === 'boolean' ? enabled : undefined })) {
        return error(res, 409, 'user_limit');
      }
      return res.writeHead(204).end();
    }
    return error(res, 404, 'not_found');
  }
  const enabledUsers = db.prepare('SELECT id FROM users WHERE enabled=1');
  return { handle, user, trustedMutation, origin,
    enabledAccountIds: () => (enabledUsers.all() as { id: string }[]).map(row => row.id),
    workspaceFile: (owner: User) => join(workspaces, owner.id + '.json'), close: () => db.close() };
}
