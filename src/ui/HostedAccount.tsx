import { Chrome, Github, KeyRound, Link2, LogIn, LogOut, Mail, UserRound, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { App } from '../App';
import { demoWorkspace, emptyWorkspace, upgradeWorkspace } from '../core/components';
import type { Workspace } from '../core/model';
import { portableWorkspace } from '../core/packages';
import { localMetrics } from '../core/runtime';
import type { UiStyle } from '../core/uiStyle';
import { assertWorkspace } from '../core/validation';
import { MetricView } from './MetricView';
import { ComponentIcon, Modal } from './shared';
import './hosted-account.css';

type User = { id: string; username: string; role: 'admin' | 'member'; email?: string | null; emailVerified?: boolean; identities?: string[] };
type ManagedUser = Pick<User, 'id' | 'username' | 'role'> & { enabled: boolean };
type Providers = { google: boolean; github: boolean };
type Session = { user: User | null; providers?: Providers };
const api = '/api/v1/auth';
const workspaces = '/api/v1/workspace';
const providerNames: Record<keyof Providers, string> = { google: 'Google', github: 'GitHub' };

class RequestError extends Error {
  constructor(readonly status: number, readonly code = '') { super(code); }
}

async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(path, {
    method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12_000),
    headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new RequestError(response.status, failure.error);
  }
  return response;
}

function message(error: unknown) {
  if (error instanceof RequestError) {
    if (error.status === 429) return '请求过多，请稍后重试。';
    if (error.code === 'invalid_login') return '用户名或密码有误，或账号已停用。';
    if (error.code === 'user_exists') return '该用户名已存在。';
    if (error.code === 'email_exists') return '该邮箱已被注册。';
    if (error.code === 'user_limit') return '已达到用户数量上限。';
    if (error.status === 422) return '请检查输入：用户名以字母或数字开头、3-32 位，邮箱格式正确，密码 8 个字符以上。';
    if (error.status === 401) return '登录已失效，请重新登录。';
    if (error.status === 403) return '当前账号没有权限执行此操作。';
  }
  return '无法完成操作，请检查网络后重试。';
}

function oauthMessage(code: string) {
  if (code === 'provider_unavailable') return '该第三方登录暂未开放，请使用账号密码登录。';
  if (code === 'identity_taken') return '该第三方账号已绑定其他用户。';
  if (code === 'user_limit') return '已达到用户数量上限。';
  if (code === 'unauthorized') return '请先登录后再绑定第三方账号。';
  if (code === 'invalid_login') return '该第三方账号关联的用户不可用。';
  if (code === 'retry_later') return '请求过多，请稍后重试。';
  return '第三方登录失败，请重试。';
}

async function loadAccountWorkspace(accountId: string) {
  const account = { 'X-Progress-Account': accountId };
  const response = await request(workspaces, 'GET', undefined, account);
  let revision = response.headers.get('ETag');
  if (!revision) throw new Error('Missing workspace revision');
  const stored: unknown = await response.json();
  if (stored !== null) assertWorkspace(stored);
  const workspace = upgradeWorkspace(stored ?? emptyWorkspace());
  let saved = workspace;
  let queue = Promise.resolve();
  function persist(next: Workspace) {
    const write = queue.catch(() => {}).then(async () => {
      if (next === saved) return;
      try {
        const response = await request(workspaces, 'PUT', portableWorkspace(next), { ...account, 'If-Match': revision! });
        revision = response.headers.get('ETag');
        if (!revision) throw new Error('Missing workspace revision');
        saved = next;
      } catch (error) {
        if (error instanceof RequestError && error.status === 412) {
          throw new Error('另一处已修改工作区。请先导出当前更改，再重新打开页面。');
        }
        if (error instanceof RequestError && (error.status === 401 || error.code === 'account_changed')) throw new Error('登录已失效。请先导出尚未保存的更改。');
        if (error instanceof RequestError && error.status === 413) throw new Error('工作区超过服务器存储上限。请减少内容后重试。');
        if (!(error instanceof RequestError) && error instanceof Error && /凭据/.test(error.message)) throw error;
        throw new Error('无法保存到服务器。请检查连接，或先导出当前工作区。');
      }
    });
    queue = write;
    return write;
  }
  return { workspace, persist, flush: () => queue };
}

function PasswordInput({ label = '密码', value, onChange, fresh = false }: {
  label?: string; value: string; onChange: (value: string) => void; fresh?: boolean;
}) {
  return <label className="field"><span>{label}</span><input type="password" required
    autoComplete={fresh ? 'new-password' : 'current-password'} minLength={fresh ? 8 : undefined} maxLength={128}
    value={value} onChange={event => onChange(event.target.value)}/></label>;
}

function AuthDialog({ close, onLogin, providers }: { close: () => void; onLogin: (user: User) => void; providers: Providers }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setNotice('');
    if (mode === 'register' && password !== confirm) { setNotice('两次输入的密码不一致。'); return; }
    setBusy(true);
    try {
      const response = await request(api + (mode === 'login' ? '/login' : '/register'), 'POST',
        mode === 'login' ? { username, password } : { username, email, password });
      const { user } = await response.json() as Session;
      if (!user) throw new Error('Missing user');
      onLogin(user);
    } catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }
  const oauth = (Object.keys(providerNames) as (keyof Providers)[]).filter(provider => providers[provider]);
  return <Modal title={mode === 'login' ? '登录 Progress' : '注册 Progress'} onClose={() => { if (!busy) close(); }}>
    <form className="hosted-account-form" onSubmit={submit}>
      {mode === 'register' && <label className="field"><span>邮箱</span><input required type="email" autoComplete="email"
        maxLength={254} value={email} onChange={event => setEmail(event.target.value)}/></label>}
      <label className="field"><span>{mode === 'login' ? '用户名或邮箱' : '用户名'}</span><input required data-autofocus
        autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={mode === 'login' ? 254 : 32}
        pattern={mode === 'register' ? String.raw`[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,31}` : undefined}
        value={username} onChange={event => setUsername(event.target.value)}/></label>
      <PasswordInput value={password} onChange={setPassword} fresh={mode === 'register'}/>
      {mode === 'register' && <PasswordInput label="重复密码" value={confirm} onChange={setConfirm} fresh/>}
      {mode === 'register' && <small className="hosted-field-hint">邮箱验证功能维护中，注册后即可直接使用。</small>}
      {notice && <p role="alert">{notice}</p>}
      <div className="hosted-account-actions">
        <button type="button" className="text-button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setNotice(''); }}>
          {mode === 'login' ? '没有账号？注册' : '已有账号？登录'}
        </button>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? (mode === 'login' ? '正在登录…' : '正在注册…') : (mode === 'login' ? '登录' : '注册')}
        </button>
      </div>
      {!!oauth.length && <>
        <p className="hosted-oauth-divider"><span>或</span></p>
        <div className="hosted-oauth">
          {oauth.map(provider => <a key={provider} className="button secondary" href={`${api}/oauth/${provider}/start`}>
            {provider === 'google' ? <Chrome size={16}/> : <Github size={16}/>}
            {mode === 'login' ? `使用 ${providerNames[provider]} 登录` : `使用 ${providerNames[provider]} 注册`}
          </a>)}
        </div>
      </>}
    </form>
  </Modal>;
}

function AccountMenu({ user, busy, onManage, onPassword, onLogout }: {
  user: User; busy: boolean; onManage: () => void; onPassword: () => void; onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => { if (event.target instanceof Node && !wrap.current?.contains(event.target)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', pointer); document.removeEventListener('keydown', key); };
  }, [open]);
  const act = (action: () => void) => () => { setOpen(false); action(); };
  return <div className="hosted-account-menu toolbar-control" ref={wrap}>
    <button className="icon-button" aria-label={`账号 ${user.username}`} title={user.username}
      aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><UserRound size={19}/></button>
    {open && <div className="popover hosted-account-popover" role="menu">
      <div className="hosted-account-identity">
        <strong>{user.username}</strong>
        <span>{user.role === 'admin' ? '管理员' : '普通用户'}{user.email ? ` · ${user.email}` : ''}</span>
      </div>
      {user.role === 'admin' && <button role="menuitem" onClick={act(onManage)}><Users size={16}/>用户管理</button>}
      <button role="menuitem" onClick={act(onPassword)}><KeyRound size={16}/>更改密码</button>
      <button role="menuitem" className="danger" disabled={busy} onClick={act(onLogout)}><LogOut size={16}/>退出登录</button>
    </div>}
  </div>;
}

function Guest({ login, notice }: { login: () => void; notice: string }) {
  const [now] = useState(Date.now);
  const [sample] = useState(() => demoWorkspace(new Date(now)));
  useEffect(() => { document.documentElement.dataset.theme = 'system'; }, []);
  return <main className="hosted-demo">
    <header className="hosted-demo-header">
      <div className="brand"><div className="brand-mark"><i/><i/><i/></div><strong>进度</strong></div>
      <button onClick={login} className="button primary"><LogIn size={18}/>登录 / 注册</button>
    </header>
    {notice && <p className="hosted-guest-notice" role="alert">{notice}</p>}
    <section aria-labelledby="sample-title">
      <h1 id="sample-title">示例工作区</h1>
      <div className="hosted-demo-grid">{sample.cards.map(card => {
        const instance = sample.instances.find(item => item.id === card.instanceId)!;
        const component = sample.components.find(item => item.manifest.id === instance.componentId)!;
        const metric = localMetrics(component, instance).find(item => item.id === card.metricId);
        return <article key={card.id} className="progress-card hosted-demo-card" style={{ '--accent': card.color } as React.CSSProperties}>
          <header className="card-header"><span className="card-icon"><ComponentIcon component={component}/></span><h2>{card.title ?? instance.name}</h2></header>
          {metric && <MetricView metric={metric} renderer={card.renderer} color={card.color} now={now}/>}
        </article>;
      })}</div>
    </section>
  </main>;
}

function UserManagement({ close }: { close: () => void }) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [notice, setNotice] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetId, setResetId] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    const response = await request(api + '/users');
    setUsers((await response.json() as { users: ManagedUser[] }).users);
  }, []);
  useEffect(() => { void refresh().catch(error => setNotice(message(error))); }, [refresh]);
  async function change(action: () => Promise<unknown>, next: () => void = () => {}) {
    if (busy) return;
    setBusy(true); setNotice('');
    try { await action(); next(); await refresh(); }
    catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }
  return <Modal title="用户管理" onClose={() => { if (!busy) close(); }} wide>
    <div className="hosted-account-users">
      {users.map(user => <div key={user.id} className="settings-row hosted-user-row">
        <div><strong>{user.username}</strong><span>{user.role === 'admin' ? '管理员' : user.enabled ? '普通用户' : '已停用'}</span></div>
        {user.role === 'member' && <div className="hosted-account-actions">
          <button className="button secondary" disabled={busy} onClick={() => { setResetId(user.id); setResetPassword(''); }}>重置密码</button>
          <button className="button secondary" disabled={busy} onClick={() => {
            if (user.enabled && !window.confirm(`停用 ${user.username} 并结束其登录会话？`)) return;
            void change(() => request(api + '/users/' + user.id, 'PATCH', { enabled: !user.enabled }));
          }}>{user.enabled ? '停用' : '启用'}</button>
        </div>}
        {resetId === user.id && <form className="hosted-account-form hosted-user-reset" onSubmit={event => {
          event.preventDefault(); void change(() => request(api + '/users/' + user.id, 'PATCH', { password: resetPassword }), () => { setResetId(''); setResetPassword(''); });
        }}>
          <PasswordInput label="新密码" value={resetPassword} onChange={setResetPassword} fresh/>
          <div className="hosted-account-actions"><button type="button" className="button secondary" onClick={() => { setResetId(''); setResetPassword(''); }}>取消</button>
            <button type="submit" className="button primary" disabled={busy}>确认重置</button></div>
        </form>}
      </div>)}
      <form className="hosted-account-form hosted-create-user" onSubmit={event => {
        event.preventDefault(); void change(() => request(api + '/users', 'POST', { username, password }), () => { setUsername(''); setPassword(''); });
      }}>
        <label className="field"><span>新用户名</span><input required autoCapitalize="none" autoComplete="off" spellCheck={false}
          minLength={3} maxLength={32} pattern={String.raw`[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,31}`} value={username} onChange={event => setUsername(event.target.value)}/></label>
        <PasswordInput label="初始密码" value={password} onChange={setPassword} fresh/>
        <div className="hosted-account-actions"><button type="submit" className="button primary" disabled={busy}>添加普通用户</button></div>
      </form>
      {notice && <p role="alert">{notice}</p>}
    </div>
  </Modal>;
}

function ChangePassword({ close, onChange }: { close: () => void; onChange: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setNotice('');
    try { await request(api + '/password', 'PATCH', { currentPassword, password }); onChange(); }
    catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }
  return <Modal title="更改密码" subtitle="更改后需要重新登录。" onClose={() => { if (!busy) close(); }}>
    <form className="hosted-account-form" onSubmit={submit}>
      <PasswordInput label="当前密码" value={currentPassword} onChange={setCurrentPassword}/>
      <PasswordInput label="新密码" value={password} onChange={setPassword} fresh/>
      {notice && <p role="alert">{notice}</p>}
      <div className="hosted-account-actions"><button type="submit" className="button primary" disabled={busy}>更改密码</button></div>
    </form>
  </Modal>;
}

export function HostedAccount({ uiStyle }: { uiStyle: UiStyle }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [providers, setProviders] = useState<Providers>({ google: false, github: false });
  const [workspace, setWorkspace] = useState<Awaited<ReturnType<typeof loadAccountWorkspace>>>();
  const [modal, setModal] = useState<'auth' | 'users' | 'password'>();
  const [notice, setNotice] = useState('');
  const [banner, setBanner] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const reset = useCallback((text = '') => { setUser(null); setWorkspace(undefined); setModal(undefined); setNotice(text); }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const failure = params.get('auth_error');
    const bound = params.get('bound');
    if (!failure && !bound) return;
    window.history.replaceState(null, '', window.location.pathname);
    setBanner(bound ? `已绑定 ${providerNames[bound as keyof Providers] ?? bound} 账号。` : oauthMessage(failure!));
  }, []);
  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(''), 6000);
    return () => window.clearTimeout(timer);
  }, [banner]);
  useEffect(() => {
    let active = true;
    setNotice('');
    void request(api + '/session').then(response => response.json() as Promise<Session>).then(session => {
      if (!active) return;
      setProviders(session.providers ?? { google: false, github: false });
      setUser(session.user);
    }).catch(error => { if (active) setNotice(message(error)); });
    return () => { active = false; };
  }, [retry]);
  useEffect(() => {
    if (!user) return;
    let active = true;
    setNotice('');
    void loadAccountWorkspace(user.id).then(value => { if (active) setWorkspace(value); }).catch(error => {
      if (active) {
        if (error instanceof RequestError && error.status === 401) reset('登录已失效，请重新登录。');
        else setNotice(message(error));
      }
    });
    return () => { active = false; };
  }, [user, retry, reset]);
  useEffect(() => {
    if (!user) return;
    const verify = () => {
      if (document.hidden) return;
      void request(api + '/session').then(response => response.json() as Promise<Session>).then(session => {
        if (session.user?.id !== user.id) reset('登录已失效，请重新登录。');
      }).catch(() => {});
    };
    const timer = window.setInterval(verify, 60000);
    document.addEventListener('visibilitychange', verify);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', verify); };
  }, [user, reset]);
  async function logout() {
    setNotice(''); setBusy(true);
    try {
      try { await workspace?.flush(); } catch {
        if (!window.confirm('有更改尚未保存。确定退出？')) return;
      }
      await request(api + '/logout', 'POST'); reset('已退出登录。');
    } catch (error) { setBanner(message(error)); }
    finally { setBusy(false); }
  }
  const account = user && <section className="settings-panel">
    <h2>账号</h2>
    <div className="settings-row"><strong><UserRound size={16}/> {user.username}</strong>
      <div className="hosted-account-actions">
        {user.role === 'admin' && <button className="button secondary" onClick={() => setModal('users')}>用户管理</button>}
        <button className="button secondary" onClick={() => setModal('password')}>更改密码</button>
        <button className="button secondary" disabled={busy} onClick={() => void logout()}><LogOut size={16}/>退出登录</button>
      </div>
    </div>
    <div className="settings-row"><strong><Mail size={16}/> 邮箱</strong>
      <span>{user.email ? `${user.email}（${user.emailVerified ? '已验证' : '未验证 · 验证功能维护中'}）` : '未设置邮箱'}</span>
    </div>
    <div className="settings-row"><strong><Link2 size={16}/> 第三方账号</strong>
      <div className="hosted-account-actions">
        {(Object.keys(providerNames) as (keyof Providers)[]).map(provider => {
          const label = providerNames[provider];
          if (user.identities?.includes(provider)) return <span key={provider} className="hosted-bound">{label} 已绑定</span>;
          if (!providers[provider]) return null;
          return <a key={provider} className="button secondary" href={`${api}/oauth/${provider}/start?mode=bind`}>绑定 {label}</a>;
        })}
        {!user.identities?.length && !providers.google && !providers.github && <span>第三方登录维护中</span>}
      </div>
    </div>
    {notice && <p role="alert">{notice}</p>}
  </section>;
  return <>
    {banner && <p className="hosted-banner" role="status">{banner}</p>}
    {user === null ? <Guest login={() => setModal('auth')} notice={notice}/> : user && workspace
      ? <App key={user.id} initialWorkspace={workspace.workspace} initialUiStyle={uiStyle} hosted={{
        accountId: user.id,
        persist: workspace.persist,
        settings: account,
        menu: <AccountMenu user={user} busy={busy} onManage={() => setModal('users')} onPassword={() => setModal('password')} onLogout={() => void logout()}/>,
      }}/>
      : <main className="hosted-demo"><p role={notice ? 'alert' : 'status'}>{notice || '正在加载工作区…'}</p>
        {notice && <button className="button secondary" onClick={() => setRetry(value => value + 1)}>重试</button>}</main>}
    {modal === 'auth' && <AuthDialog providers={providers} close={() => setModal(undefined)} onLogin={value => { setModal(undefined); setUser(value); }}/>}
    {modal === 'users' && user?.role === 'admin' && <UserManagement close={() => setModal(undefined)}/>}
    {modal === 'password' && user && <ChangePassword close={() => setModal(undefined)} onChange={() => reset('密码已更改，请重新登录。')}/>}
  </>;
}
