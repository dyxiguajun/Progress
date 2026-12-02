import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type { Workspace } from '../core/model';
import { hostedCodexAvailable, setHostedCodexToken } from '../core/codex';
import { configuredProgressOrigin, parseProgressOrigin, probeProgressServer, progressRequest, saveProgressOrigin } from '../core/progressServer';
import { AgentSettings } from './Pairing';
import { importFile, portableWorkspace } from '../core/packages';

const endpoint = '/api/v1/workspace';

type Props = {
  workspace: Workspace;
  onRestore: (workspace: Workspace) => void;
  onConnectCodex: () => void;
};

export function ConnectionSettings(props: Props) {
  return Capacitor.isNativePlatform() ? <NativeServerSettings {...props}/> : <WebConnectionSettings {...props}/>;
}

function WebConnectionSettings(props: Props) {
  const [deployment, setDeployment] = useState<'local' | 'server'>();
  useEffect(() => {
    const controller = new AbortController();
    if (!['https:', 'http:'].includes(window.location.protocol)) {
      setDeployment('local');
      return;
    }
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]);
    void probeProgressServer(undefined, signal)
      .then(() => setDeployment('server'))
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

function NativeServerSettings(props: Props) {
  const [origin, setOrigin] = useState(configuredProgressOrigin);
  const [address, setAddress] = useState(origin);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function connect(remove = false) {
    setBusy(true);
    setNotice('');
    try {
      let next = '';
      if (!remove) {
        try { next = parseProgressOrigin(address); }
        catch { setNotice('请输入 HTTPS 服务器地址，地址里无需附带路径。'); return; }
        try { await probeProgressServer(next, AbortSignal.timeout(12000)); }
        catch { setNotice('连接失败。请检查服务器地址和网络，再重试。'); return; }
      }
      if (next !== origin) setHostedCodexToken('');
      await saveProgressOrigin(next);
      setOrigin(next);
      setAddress(next);
      setNotice(next ? '服务器已保存。' : '已移除服务器地址。');
    } catch {
      setNotice('无法保存服务器地址，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <section className="settings-panel server-workspace">
      <h2>服务器</h2>
      <form onSubmit={event => { event.preventDefault(); void connect(); }}>
        <label className="field">
          <span>服务器地址</span>
          <input type="url" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
            value={address} placeholder="https://progress.example.com" onChange={event => setAddress(event.target.value)} disabled={busy}/>
        </label>
        <div className="server-address-actions">
          <button className="button secondary" type="submit" disabled={busy || !address.trim()}>连接服务器</button>
          {origin && <button className="text-button" type="button" disabled={busy} onClick={() => void connect(true)}>移除地址</button>}
        </div>
      </form>
      {(busy || notice) && <p className="section-empty" role="status">{busy ? '正在连接服务器…' : notice}</p>}
    </section>
    {origin ? <ServerWorkspace {...props} key={origin}/> : <AgentSettings/>}
  </>;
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
    const request = { signal: AbortSignal.timeout(12_000) };
    try {
      if (write) {
        let body: string;
        try { body = JSON.stringify(portableWorkspace(workspace)); }
        catch { setNotice('无法保存。请检查工作区配置是否包含凭据。'); return; }
        const current = await progressRequest(endpoint, { ...request, method: 'HEAD', headers });
        if (current.status === 401) { setNotice('令牌无效，请检查后重试。'); return; }
        const revision = current.headers.get('ETag');
        if (!current.ok || !revision) throw new Error();
        if (revision !== '"empty"' && !window.confirm('替换服务器上的工作区备份？')) return;
        const result = await progressRequest(endpoint, {
          method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json', 'If-Match': revision }, body, signal: AbortSignal.timeout(12_000)
        });
        if (result.status === 412) { setNotice('服务器备份已更新，请重新保存。'); return; }
        if (result.status === 413) { setNotice('工作区超过 2 MB，请减少内容后重试。'); return; }
        if (result.status === 422) { setNotice('工作区配置无效，请检查后重试。'); return; }
        if (!result.ok) throw new Error();
        setNotice('已保存到服务器。');
      } else {
        const result = await progressRequest(endpoint, { ...request, headers });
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
