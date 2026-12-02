#!/usr/bin/env node
// A test-only protocol peer. Never used by production detection.
import { createInterface } from 'node:readline';
const scenario = process.env.PROGRESS_TEST_SCENARIO;
let signedIn = !['signed-out', 'hosted'].includes(scenario);
let loginTimer;
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line); if (id === undefined) return;
  let result;
  if (method === 'initialize') result = { userAgent: 'codex/0.160.1' };
  else if (method === 'account/read') result = { account: !signedIn ? null : { type: 'chatgpt', email: 'private@example.com', planType: 'plus' }, requiresOpenaiAuth: true };
  else if (method === 'account/rateLimits/read') {
    if (scenario === 'expired') { process.stdout.write(JSON.stringify({ id, error: { code: -32000, message: '401 unauthorized private accessToken=secret' } })+'\n'); return; }
    result = { accountId: 'private-id', rateLimitsByLimitId: { codex: { primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1791400000 }, secondary: null, token: 'secret' } }, accessToken: 'secret' };
  } else if (method === 'account/login/start') {
    if (params?.type === 'chatgptDeviceCode') {
      result = { type: 'chatgptDeviceCode', loginId: 'test-id', verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-CODE' };
      if (scenario === 'hosted') loginTimer = setTimeout(() => {
        signedIn = true;
        process.stdout.write(JSON.stringify({ method: 'account/login/completed', params: { loginId: 'test-id', success: true } })+'\n');
      }, 240);
    } else result = { type: 'chatgpt', loginId: 'test-id', authUrl: 'https://auth.openai.com/test' };
  }
  else if (method === 'account/login/cancel') { clearTimeout(loginTimer); result = {}; }
  else if (method === 'account/logout') { clearTimeout(loginTimer); signedIn = false; result = {}; }
  else { process.stdout.write(JSON.stringify({ id, error: { code: -32601, message: 'unknown' } })+'\n'); return; }
  process.stdout.write(JSON.stringify({ id, result })+'\n');
});
