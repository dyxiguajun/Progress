import { pathToFileURL } from 'node:url';
import { strict as assert } from 'node:assert';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

const origin = 'https://progress.example.test';
const prefix = '/api/v1/auth';
const workspacePath = '/api/v1/workspace';

test('hosted accounts secure sessions, administration and isolated workspaces', async () => {
  const data = await mkdtemp(join(tmpdir(), 'progress-account-test-'));
  const password = randomBytes(16).toString('hex');
  const memberPassword = randomBytes(16).toString('hex');
  const salt = randomBytes(16);
  const bootstrap = join(data, 'admin.hash');
  await writeFile(bootstrap, salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex'));
  const providerMock = join(data, 'oauth.mjs');
  await writeFile(providerMock, `
    import { createHash } from 'node:crypto';
    globalThis.fetch = async (url, init) => {
      if (url === 'https://github.com/login/oauth/access_token') {
        const verifier = init.body.get('code_verifier');
        const challenge = verifier && createHash('sha256').update(verifier).digest('base64url');
        if (!challenge || challenge !== init.body.get('code')) return new Response(null, { status: 401 });
        return Response.json({ access_token: 'fixture-token' });
      }
      if (url === 'https://api.github.com/user' && init.headers.Authorization === 'Bearer fixture-token') {
        return Response.json({ id: 1234 });
      }
      throw new Error('Unexpected provider request');
    };
  `);
  const child = spawn(process.execPath, ['--import', pathToFileURL(providerMock).href, 'server-dist/index.js'], { env: {
    ...process.env, PORT: '0', HOST: '127.0.0.1', PROGRESS_DATA_DIR: data,
    PROGRESS_ACCOUNTS_ORIGIN: origin, PROGRESS_ADMIN_USERNAME: 'test-admin', PROGRESS_ADMIN_PASSWORD_HASH_FILE: bootstrap,
    PROGRESS_PUBLIC_SIGNUP: '0',
    PROGRESS_GOOGLE_CLIENT_ID: '', PROGRESS_GOOGLE_CLIENT_SECRET: '',
    PROGRESS_GITHUB_CLIENT_ID: 'fixture-client', PROGRESS_GITHUB_CLIENT_SECRET: 'fixture-secret',
  } });
  let url;
  let output = '';
  child.stdout.on('data', data => { output += data.toString(); });
  try {
    for (let i = 0; i < 70 && !url; i++) {
      const port = /port: (\d+)/.exec(output)?.[1];
      if (port) url = 'http://127.0.0.1:' + port;
      else await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(url, 'server must start');
    const call = (path, method = 'GET', { body, cookie, account, headers } = {}) => fetch(url + path, {
      method, headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}), ...(account ? { 'X-Progress-Account': account } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const login = (username, password) => call(prefix + '/login', 'POST', { body: { username, password } });
    assert.match(await (await call('/')).text(), /name="progress-accounts"/);
    assert.deepEqual(await (await call(prefix + '/session')).json(), { enabled: true, providers: { google: false, github: true }, user: null });
    assert.equal((await call(workspacePath)).status, 401);
    assert.equal((await call(prefix + '/users')).status, 401);
    assert.equal((await login('test-admin', 'incorrect')).status, 401);
    assert.equal((await call(prefix + '/login', 'POST', { body: { username: 'test-admin', password }, headers: { Origin: 'https://other.example' } })).status, 403);
    const oauthStart = await fetch(url + prefix + '/oauth/google/start', { redirect: 'manual' });
    assert.equal(oauthStart.status, 302);
    assert.match(oauthStart.headers.get('Location'), /auth_error=provider_unavailable/);
    for (const username of ['self-made', 'test-admin']) {
      const registered = await call(prefix + '/register', 'POST', { body: { username, email: 'self@example.test', password: memberPassword } });
      assert.equal(registered.status, 403);
      assert.deepEqual(await registered.json(), { error: 'registration_closed' });
      assert.equal(registered.headers.get('Set-Cookie'), null);
    }
    const accountFile = join(data, 'accounts', 'accounts.sqlite');
    const legacyId = randomBytes(16).toString('hex');
    const fixtureHash = salt.toString('hex') + ':' + scryptSync(memberPassword, salt, 64).toString('hex');
    const legacyDb = new DatabaseSync(accountFile);
    legacyDb.prepare("INSERT INTO users (id, username, role, password_hash, email) VALUES (?, 'legacy-user', 'member', ?, 'legacy@example.test')").run(legacyId, fixtureHash);
    legacyDb.close();
    assert.equal((await login('legacy@example.test', memberPassword)).status, 200);
    assert.equal((await login('legacy-user', memberPassword)).status, 200);
    const admin = await login('test-admin', password);
    assert.equal(admin.status, 200);
    const adminCookie = admin.headers.get('Set-Cookie');
    assert.match(adminCookie, /^__Host-progress_session=[a-f0-9]{64}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict$/);
    const adminId = (await admin.json()).user.id;
    const asAdmin = { cookie: adminCookie.split(';')[0], account: adminId };
    const oauth = (path, cookie) => fetch(url + prefix + '/oauth/github/' + path, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
    async function githubFlow(mode = 'login', cookie) {
      const start = await oauth('start?mode=' + mode, cookie);
      const provider = new URL(start.headers.get('Location'));
      assert.equal(provider.searchParams.get('code_challenge_method'), 'S256');
      assert.match(start.headers.get('Set-Cookie'), /^__Host-progress_oauth=[a-f0-9]{64}; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/);
      const browser = start.headers.get('Set-Cookie').split(';')[0];
      const callback = 'callback?' + new URLSearchParams({ state: provider.searchParams.get('state'), code: provider.searchParams.get('code_challenge') });
      return { browser, callback };
    }
    const unlinked = await githubFlow();
    assert.equal((await oauth(unlinked.callback, unlinked.browser)).headers.get('Location'), '/?auth_error=identity_unlinked');
    const binding = await githubFlow('bind', asAdmin.cookie);
    assert.equal((await oauth(binding.callback)).headers.get('Location'), '/?auth_error=oauth_state');
    assert.equal((await oauth(binding.callback, binding.browser)).headers.get('Location'), '/?bound=github');
    assert.equal((await oauth(binding.callback, binding.browser)).headers.get('Location'), '/?auth_error=oauth_state');
    const linked = await githubFlow();
    const linkedLogin = await oauth(linked.callback, linked.browser);
    assert.equal(linkedLogin.headers.get('Location'), '/');
    const linkedCookie = linkedLogin.headers.getSetCookie().find(value => value.startsWith('__Host-progress_session='));
    assert.ok(linkedCookie);
    assert.equal((await (await call(prefix + '/session', 'GET', { cookie: linkedCookie.split(';')[0] })).json()).user.id, adminId);
    const member = await call(prefix + '/users', 'POST', { ...asAdmin, body: { username: 'test-member', password: memberPassword, role: 'admin' } });
    assert.equal(member.status, 201);
    const memberJson = await member.json();
    assert.equal(memberJson.role, 'member');
    const memberLogin = await login('test-member', memberPassword);
    assert.equal(memberLogin.status, 200);
    const asMember = { cookie: memberLogin.headers.get('Set-Cookie').split(';')[0], account: memberJson.id };
    const staleLogout = await call(prefix + '/logout', 'POST', { ...asMember, account: adminId });
    assert.equal(staleLogout.status, 409);
    assert.equal(staleLogout.headers.get('Set-Cookie'), null);
    assert.equal((await (await call(prefix + '/session', 'GET', asMember)).json()).user.id, memberJson.id);
    assert.equal((await call(prefix + '/users', 'GET', asMember)).status, 403);
    assert.equal((await call(workspacePath, 'GET', { ...asMember, account: adminId })).status, 403);
    const componentId = 'dev.progress.mi-home';
    const connectionId = 'mi-home-test-connection';
    const workspace = {
      schema: 'progress/workspace/v1', name: 'Account smoke fixture', theme: 'system',
      components: [{
        manifest: {
          schema: 'progress/module/v1', id: componentId, name: 'Test device',
          version: '0.2.0', author: 'Progress', description: 'Fixture',
          runtime: { type: 'mi_home' }, permissions: ['network'],
          configuration: { schema: 'config.schema.json' }, renderer: 'number',
        },
        configSchema: { type: 'object', properties: { device: { type: 'string' } }, required: ['device'] },
        category: 'services', icon: 'activity', builtin: true,
      }],
      connections: [{
        id: connectionId, providerId: 'home-assistant', label: 'Test Home Assistant',
        method: 'oauth', kind: 'direct', priority: 0,
      }],
      instances: [{
        id: 'mi-home-test-device', componentId, name: 'Test device',
        config: { device: 'fixture-device' }, connectionIds: [connectionId],
        createdAt: '2026-11-29T18:00:00Z',
      }],
      cards: [{
        id: 'mi-home-test-card', instanceId: 'mi-home-test-device',
        metricId: 'main', renderer: 'number', color: '#427e76',
      }],
    };
    const write = await call(workspacePath, 'PUT', { ...asAdmin, body: workspace, headers: { 'If-Match': '"empty"' } });
    assert.equal(write.status, 204);
    assert.equal((await (await call(workspacePath, 'GET', asMember)).json()), null);
    const savedWorkspace = await (await call(workspacePath, 'GET', asAdmin)).json();
    assert.equal(savedWorkspace.name, workspace.name);
    assert.equal(savedWorkspace.components[0].manifest.runtime.type, 'mi_home');
    assert.deepEqual(savedWorkspace.instances[0].connectionIds, [connectionId]);
    assert.equal(savedWorkspace.cards[0].id, workspace.cards[0].id);
    assert.equal(savedWorkspace.connections[0].reconnect, true);
    assert.equal((await call(workspacePath, 'PUT', { ...asMember, account: adminId, body: workspace, headers: { 'If-Match': '"empty"' } })).status, 403);
    assert.equal((await call(workspacePath, 'PUT', { ...asAdmin, body: workspace, headers: { 'If-Match': '"empty"' } })).status, 412);
    assert.equal((await call(prefix + '/users/' + adminId, 'PATCH', { ...asAdmin, body: { enabled: false } })).status, 403);
    const capacityDb = new DatabaseSync(accountFile);
    const addFixture = capacityDb.prepare("INSERT INTO users (id, username, role, password_hash) VALUES (?, ?, 'member', ?)");
    for (let i = 0; i < 97; i++) addFixture.run(randomBytes(16).toString('hex'), `capacity-user-${i}`, fixtureHash);
    capacityDb.close();
    const create = username => call(prefix + '/users', 'POST', { ...asAdmin, body: { username, password: memberPassword } });
    assert.deepEqual(await (await create('at-capacity')).json(), { error: 'user_limit' });
    assert.equal((await call(prefix + '/users/' + memberJson.id, 'PATCH', { ...asAdmin, body: { enabled: false } })).status, 204);
    const releases = await Promise.all([create('replacement-a'), create('replacement-b')]);
    assert.deepEqual(releases.map(response => response.status).sort(), [201, 409]);
    assert.deepEqual(await (await call(prefix + '/users/' + memberJson.id, 'PATCH', { ...asAdmin, body: { enabled: true } })).json(), { error: 'user_limit' });
    assert.equal((await call(workspacePath, 'GET', asMember)).status, 401);
    assert.equal((await login('test-member', memberPassword)).status, 401);
    const revokedBinding = await githubFlow('bind', asAdmin.cookie);
    assert.equal((await call(prefix + '/logout', 'POST', asAdmin)).status, 204);
    assert.equal((await oauth(revokedBinding.callback, revokedBinding.browser)).headers.get('Location'), '/?auth_error=unauthorized');
    assert.equal((await call(workspacePath, 'GET', asAdmin)).status, 401);
  } finally {
    child.kill();
    if (child.exitCode === null) await once(child, 'exit');
    await rm(data, { recursive: true, force: true });
  }
});

test('public registration uses a one-time verification and creates a normal isolated account', async () => {
  const data = await mkdtemp(join(tmpdir(), 'progress-signup-test-'));
  const password = randomBytes(16).toString('hex');
  const salt = randomBytes(16), bootstrap = join(data, 'admin.hash');
  await writeFile(bootstrap, salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex'));
  const child = spawn(process.execPath, ['server-dist/index.js'], { env: {
    ...process.env, PORT: '0', HOST: '127.0.0.1', PROGRESS_DATA_DIR: data,
    PROGRESS_ACCOUNTS_ORIGIN: origin, PROGRESS_ADMIN_USERNAME: 'test-admin', PROGRESS_ADMIN_PASSWORD_HASH_FILE: bootstrap,
    PROGRESS_PUBLIC_SIGNUP: '1',
  } });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  try {
    let port;
    for (let i = 0; i < 80 && !port; i++) {
      port = /port: (\d+)/.exec(output)?.[1];
      if (!port) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(port);
    const base = 'http://127.0.0.1:' + port;
    const post = (path, body, headers) => fetch(base + prefix + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    assert.equal((await (await fetch(base + prefix + '/session')).json()).registration, true);
    const challenge = await (await fetch(base + prefix + '/register/challenge')).json();
    const solution = await solveChallenge({ challenge, deriveKey });
    assert.ok(solution);
    const proof = Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
    const register = (username, proof, headers) => post('/register', { username, password, proof, role: 'admin' }, headers);
    assert.equal((await register('new-member', 'bad-proof')).status, 422);
    assert.equal((await register('new-member', proof, { 'CF-Connecting-IP': '192.0.2.1' })).status, 422);
    const attempts = await Promise.all([register('new-member', proof), register('other-member', proof)]);
    assert.deepEqual(attempts.map(response => response.status).sort(), [201, 422]);
    const registered = attempts.find(response => response.status === 201);
    const { user } = await registered.json();
    assert.equal(user.role, 'member');
    const cookie = registered.headers.getSetCookie().find(value => value.startsWith('__Host-progress_session=')).split(';')[0];
    assert.equal((await fetch(base + prefix + '/users', { headers: { Cookie: cookie } })).status, 403);
    const workspace = await fetch(base + workspacePath, { headers: { Cookie: cookie, 'X-Progress-Account': user.id } });
    assert.equal(workspace.headers.get('X-Progress-Revision'), '"empty"');
    assert.equal(await workspace.json(), null);
    assert.equal((await register('replay-member', proof)).status, 422);
    assert.equal((await post('/login', { username: user.username, password })).status, 200);
    assert.equal((await post('/login', { username: 'test-admin', password })).status, 200);
    const freshProof = async () => {
      const challenge = await (await fetch(base + prefix + '/register/challenge')).json();
      const solution = await solveChallenge({ challenge, deriveKey });
      assert.ok(solution);
      return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
    };
    const invalid = await register('broken@school..edu', proof);
    assert.equal(invalid.status, 422);
    assert.equal((await invalid.json()).error, 'invalid_signup_identifier');
    for (const email of ['student+progress@example.edu', 'owner@example.technology']) {
      const response = await register(email.toUpperCase(), await freshProof());
      assert.equal(response.status, 201);
      const result = (await response.json()).user;
      assert.equal(result.email, email);
      assert.equal(result.emailVerified, false);
      assert.equal((await post('/login', { username: email, password })).status, 200);
    }
    const duplicate = await register('Student+Progress@Example.EDU', await freshProof());
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error, 'email_in_use');
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
    await rm(data, { recursive: true, force: true });
  }
});
