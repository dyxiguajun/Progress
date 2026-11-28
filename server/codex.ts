import type { IncomingMessage, ServerResponse } from 'node:http';
import { AgentError, CodexAgent } from '../scripts/codex-agent.mjs';
import { adaptCodexUsage } from '../src/core/codex';

const interval = 300_000;
const routes = new Map([
  ['status', 'GET'], ['usage', 'GET'], ['login', 'POST'],
  ['login/cancel', 'POST'], ['logout', 'POST']
]);

export function createHostedCodex() {
  const agent = new CodexAgent();
  let sample: Awaited<ReturnType<CodexAgent['usage']>> | undefined;
  let failure: AgentError | undefined;
  let epoch = 0;
  let changing = false;
  let deviceAuthorization: Awaited<ReturnType<CodexAgent['login']>> | undefined;
  let collecting: Promise<void> | undefined;
  let refreshPending = false;
  let stopped = false;

  async function collect() {
    if (stopped || changing || agent.loginId) return;
    if (collecting) return collecting;
    const generation = epoch;
    collecting = (async () => {
      try {
        const result = await agent.usage();
        adaptCodexUsage(result);
        if (generation === epoch) {
          sample = result;
          failure = undefined;
        }
      } catch (cause) {
        if (generation !== epoch) return;
        failure = cause instanceof AgentError ? cause : new AgentError('invalid', 'Codex 配额数据暂不可用。');
        if (['auth', 'unsupported-account', 'account-mismatch'].includes(failure.code)) sample = undefined;
      }
    })();
    try { await collecting; }
    finally {
      collecting = undefined;
      if (refreshPending) {
        refreshPending = false;
        void collect();
      }
    }
  }

  agent.listeners.add(event => {
    if (event === 'connection') deviceAuthorization = undefined;
    if (event !== 'login-completed') return;
    deviceAuthorization = undefined;
    if (collecting) refreshPending = true;
    else void collect();
  });
  const timer = setInterval(() => void collect(), interval);
  timer.unref();
  void collect();

  return {
    stop() { stopped = true; ++epoch; clearInterval(timer); agent.stop(); },
    async handle(req: IncomingMessage, res: ServerResponse, route: string) {
      function reply(status: number, data: unknown) {
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
      }
      const method = routes.get(route);
      if (!method) return reply(404, { code: 'unavailable' });
      if (req.method !== method) {
        res.setHeader('Allow', method);
        return reply(405, { code: 'unavailable' });
      }
      if (changing) return reply(409, { code: 'connection', message: '正在更新 Codex 授权，请稍后重试。' });
      try {
        if (route === 'status') return reply(200, { ...await agent.status(), devicePending: Boolean(agent.loginId && deviceAuthorization) });
        if (route === 'usage') {
          if (sample) return reply(200, { ...sample, ...(failure ? { stale: true } : {}) });
          if (failure) throw failure;
          return reply(503, { code: 'connection', message: '正在等待 NAS 的首次配额采集，请稍后重试。' });
        }
        changing = true;
        ++epoch;
        try {
          if (route === 'login') {
            if (agent.loginId && deviceAuthorization) return reply(200, deviceAuthorization);
            const current = await agent.status();
            if (current.state === 'ready') return reply(409, { code: 'connection', message: '已连接 Codex。切换账户前请先断开连接。' });
            sample = undefined;
            failure = undefined;
            deviceAuthorization = await agent.login(true);
            return reply(200, deviceAuthorization);
          }
          deviceAuthorization = undefined;
          if (route === 'logout') {
            sample = undefined;
            failure = undefined;
            await agent.logout();
          } else await agent.cancelLogin();
          return reply(200, {});
        } finally {
          changing = false;
          if (collecting) refreshPending = true;
          else void collect();
        }
      } catch (cause) {
        return reply(503, cause instanceof AgentError
          ? { code: cause.code, message: cause.message }
          : { code: 'unavailable', message: '无法连接 NAS 上的 Codex，请稍后重试。' });
      }
    }
  };
}
