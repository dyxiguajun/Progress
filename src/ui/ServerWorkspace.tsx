import { useEffect, useState } from 'react';
import type { Workspace } from '../core/model';
import { hostedCodexAvailable, setHostedCodexToken } from '../core/codex';
import { AgentSettings } from './Pairing';
import { importFile, portableWorkspace } from '../core/packages';

const endpoint = '/api/v1/workspace';
const options = { cache: 'no-store', redirect: 'error', credentials: 'omit', mode: 'same-origin' } as const;

type Props = {
  workspace: Workspace;
  onRestore: (workspace: Workspace) => void;
  onConnectCodex: () => void;
};

export function ConnectionSettings(props: Props) {
  const [deployment, setDeployment] = useState<'local' | 'server'>();
  useEffect(() => {
    const controller = new AbortController();
    if (!['https:', 'http:'].includes(window.location.protocol)) {
      setDeployment('local');
      return;
    }
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]);
    void fetch('/api/v1/health', { ...options, signal })
      .then(response => response.ok && response.headers.get('Content-Type')?.includes('application/json') ? response.json() : null)
      .then(body => setDeployment(body?.service === 'progress' && body?.api === 1 ? 'server' : 'local'))
      .catch(() => { if (!controller.signal.aborted) setDeployment('local'); });
    return () => controller.abort();
  }, []);

  if (deployment === 'local') return <AgentSettings/>;
  if (deployment !== 'server') return null;
  if (!window.isSecureContext) return <section className="settings-panel">
    <h2>服务器备份</h2>
    <p className="section-empty">请通过 HTTPS 地址打开此页面，再输入访问令牌。</p>
  </section>;
  return <ServerWorkspace {...props}/>;
}

function ServerWorkspace({ workspace, onRestore, onConnectCodex }: Props) {
  const [codex, setCodex] = useState(false);
  useEffect(() => { void hostedCodexAvailable().then(setCodex); }, []);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function transfer(write: boolean) {
    setBusy(true);
    setNotice('');
    const headers = { Authorization: `Bearer ${token.trim()}` };
    const request = { ...options, signal: AbortSignal.timeout(12_000) };
    try {
      if (write) {
        let body: string;
        try { body = JSON.stringify(portableWorkspace(workspace)); }
        catch { setNotice('无法保存。请检查工作区配置是否包含凭据。'); return; }
        const current = await fetch(endpoint, { ...request, method: 'HEAD', headers });
        if (current.status === 401) { setNotice('令牌无效，请检查后重试。'); return; }
        const revision = current.headers.get('ETag');
        if (!current.ok || !revision) throw new Error();
        if (revision !== '"empty"' && !window.confirm('替换服务器上的工作区备份？')) return;
        const result = await fetch(endpoint, {
          ...options, method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json', 'If-Match': revision }, body, signal: AbortSignal.timeout(12_000)
        });
        if (result.status === 412) { setNotice('服务器备份已更新，请重新保存。'); return; }
        if (result.status === 413) { setNotice('工作区超过 2 MB，请减少内容后重试。'); return; }
        if (result.status === 422) { setNotice('工作区配置无效，请检查后重试。'); return; }
        if (!result.ok) throw new Error();
        setNotice('已保存到服务器。');
      } else {
        const result = await fetch(endpoint, { ...request, headers });
        if (result.status === 401) { setNotice('令牌无效，请检查后重试。'); return; }
        if (!result.ok) throw new Error();
        if (result.headers.get('ETag') === '"empty"') { setNotice('服务器上还没有备份。'); return; }
        const imported = await importFile('server.progress', await result.arrayBuffer());
        if (!imported.workspace) throw new Error();
        onRestore(imported.workspace);
      }
    } catch {
      setNotice('操作未完成。请检查服务器连接后重试。');
    } finally {
      setBusy(false);
    }
  }

  return <section className="settings-panel server-workspace">
    <h2>服务器备份</h2>
    {codex && <div className="settings-row"><strong>Codex</strong><button className="button secondary" onClick={() => { if (token.trim()) setHostedCodexToken(token); onConnectCodex(); }}>连接 Codex</button></div>}
    <div className="settings-row">
      <label htmlFor="progress-server-token"><strong>访问令牌</strong></label>
      <input id="progress-server-token" type="password" value={token} autoComplete="off" spellCheck={false}
        onChange={event => setToken(event.target.value)} disabled={busy}/>
    </div>
    <div className="settings-row">
      <button className="button secondary" disabled={busy || !token.trim()} onClick={() => void transfer(false)}>恢复备份</button>
      <button className="button secondary" disabled={busy || !token.trim()} onClick={() => void transfer(true)}>保存工作区</button>
    </div>
    {(busy || notice) && <p className="section-empty" role="status">{busy ? '正在连接服务器…' : notice}</p>}
  </section>;
}
