import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronRight, Chrome, Eye, EyeOff, Github, KeyRound, Link2, LogIn, LogOut, Mail, Repeat2, UserRound, Users } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { demoWorkspace, emptyWorkspace, upgradeWorkspace } from '../core/components';
import { readHostedDraft, restoreHostedGrants, saveHostedGrants, strongWorkspaceRevision, workspaceRevision, writeHostedDraft, type HostedDraft } from '../core/hostedWorkspace';
import type { Workspace } from '../core/model';
import { packageWorkspace, portableWorkspace } from '../core/packages';
import { localMetrics } from '../core/runtime';
import { download } from '../core/storage';
import type { UiStyle } from '../core/uiStyle';
import { assertWorkspace } from '../core/validation';
import { MetricView } from './MetricView';
import { componentName } from './componentCopy';
import { ComponentIcon, Modal } from './shared';
import './hosted-account.css';

type User = { id: string; username: string; role: 'admin' | 'member'; email?: string | null; emailVerified?: boolean; identities?: string[] };
type ManagedUser = Pick<User, 'id' | 'username' | 'role'> & { enabled: boolean };
type Providers = { google: boolean; github: boolean };
type Session = { user: User | null; providers?: Providers; registration?: boolean };
type LeaveAccount = (action: 'logout' | 'switch') => void;
const api = '/api/v1/auth';
const workspaces = '/api/v1/workspace';
const providerNames: Record<keyof Providers, string> = { google: 'Google', github: 'GitHub' };
const SignupProof = lazy(() => import('./SignupProof'));
// A guest only needs the read-only examples, not the grid, editors or device tools.
const App = lazy(() => import('../App').then(module => ({ default: module.App })));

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
    if (error.code === 'invalid_login') return '账号或密码有误，或账号已停用。';
    if (error.code === 'registration_closed') return '自助注册暂未开放。';
    if (error.code === 'signup_verification_failed') return '验证已失效，请重新完成验证。';
    if (error.code === 'invalid_signup_identifier') return '请输入有效邮箱，或使用 3–32 位、以字母或数字开头的用户名。';
    if (error.code === 'invalid_signup_password') return '密码至少 8 个字符，最多 128 字节。';
    if (error.code === 'email_in_use') return '该邮箱已注册，请直接登录。';
    if (error.code === 'user_exists') return '该用户名已存在。';
    if (error.code === 'user_limit') return '已达到活跃账号上限。可先停用一个普通账号。';
    if (error.code === 'invalid_password') return '请检查当前密码。新密码至少 8 个字符，最多 128 字节。';
    if (error.status === 422) return '用户名须以字母或数字开头，总长 3–32 位。密码至少 8 个字符，最多 128 字节。';
    if (error.status === 401) return '登录已失效，请重新登录。';
    if (error.status === 403) return '当前账号没有权限执行此操作。';
  }
  return '无法完成操作，请检查网络后重试。';
}

function oauthMessage(code: string) {
  if (code === 'provider_unavailable') return '该第三方登录暂未开放，请使用账号密码登录。';
  if (code === 'identity_taken') return '该第三方账号已绑定其他用户。';
  if (code === 'identity_unlinked') return '请先用用户名或邮箱登录，再到设置中绑定该账号。';
  if (code === 'unauthorized') return '请先登录后再绑定第三方账号。';
  if (code === 'invalid_login') return '该第三方账号关联的用户不可用。';
  if (code === 'retry_later') return '请求过多，请稍后重试。';
  return '第三方登录失败，请重试。';
}

async function loadAccountWorkspace(accountId: string) {
  const account = { 'X-Progress-Account': accountId };
  const response = await request(workspaces, 'GET', undefined, account);
  let revision = workspaceRevision(response.headers);
  const stored: unknown = await response.json();
  if (stored !== null) assertWorkspace(stored);
  const workspace = await restoreHostedGrants(accountId, upgradeWorkspace(stored ?? emptyWorkspace()));
  let saved = JSON.stringify(portableWorkspace(workspace));
  let recovery = readHostedDraft(accountId);
  if (recovery && JSON.stringify(recovery.workspace) === saved) {
    writeHostedDraft(accountId);
    recovery = undefined;
  }
  let pending: HostedDraft | undefined;
  let queue = Promise.resolve();
  function persist(next: Workspace) {
    if (next === workspace && !pending) return queue;
    let draft: HostedDraft;
    try { draft = { revision, workspace: portableWorkspace(next) }; }
    catch (error) { return Promise.reject(error); }
    pending = draft;
    writeHostedDraft(accountId, draft);
    const write = queue.catch(() => {}).then(async () => {
      await saveHostedGrants(accountId, next);
      try {
        const body = JSON.stringify(draft.workspace);
        if (body !== saved) {
          try {
            const response = await request(workspaces, 'PUT', draft.workspace, { ...account, 'If-Match': revision });
            revision = workspaceRevision(response.headers);
          } catch (error) {
            if (!(error instanceof RequestError && error.status === 412)) throw error;
            // The server may have saved the write before the browser lost its reply.
            const latest = await request(workspaces, 'GET', undefined, account);
            if (JSON.stringify(await latest.json()) !== body) throw error;
            revision = workspaceRevision(latest.headers);
          }
          saved = body;
        }
        if (pending === draft) pending = undefined;
        else if (pending) pending.revision = revision;
        writeHostedDraft(accountId, pending);
      } catch (error) {
        if (error instanceof RequestError && error.status === 412) {
          throw new Error('服务器工作区已在其他地方更改。本页保留了草稿，刷新后可导出。');
        }
        if (error instanceof RequestError && (error.status === 401 || error.code === 'account_changed')) throw new Error('登录已失效。重新登录原账号后可恢复草稿。');
        if (error instanceof RequestError && error.status === 429) throw new Error('保存过于频繁。工作区草稿已保留，请稍后刷新重试。');
        if (error instanceof RequestError && error.status === 413) throw new Error('工作区超过服务器存储上限。请减少内容后重试。');
        if (error instanceof RequestError && error.status === 422) throw new Error('服务器无法保存当前工作区格式。请导出草稿，再检查最近的修改。');
        if (!(error instanceof RequestError) && error instanceof Error && /凭据/.test(error.message)) throw error;
        throw new Error('无法保存到服务器。请检查连接，或先导出当前工作区。');
      }
    });
    queue = write;
    return write;
  }
  return { workspace, persist, flush: () => queue, recovery, canRestore: !!recovery && strongWorkspaceRevision(recovery.revision) === revision };
}

function PasswordInput({ label = '密码', value, onChange, fresh = false }: {
  label?: string; value: string; onChange: (value: string) => void; fresh?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return <div className="hosted-password field">
    <label htmlFor={id}>{label}</label>
    <div className="password-control">
      <input id={id} type={visible ? 'text' : 'password'} name={fresh ? 'newPassword' : 'password'} required
        autoComplete={fresh ? 'new-password' : 'current-password'} minLength={fresh ? 8 : undefined} maxLength={128}
        autoCapitalize="none" spellCheck={false} value={value} onChange={event => onChange(event.target.value)}/>
      <button className="icon-button" type="button" aria-label={`${visible ? '隐藏' : '显示'}${label}`}
        onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
    </div>
  </div>;
}

function AuthDialog({ close, onLogin, providers, register, switchMode }: {
  close: () => void; onLogin: (user: User) => void; providers: Providers; register: boolean; switchMode?: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [proof, setProof] = useState('');
  const [proofRetry, setProofRetry] = useState(0);
  async function submit(event: FormEvent) {
    event.preventDefault(); setNotice('');
    if (busy || register && !proof) return;
    setBusy(true);
    try {
      const response = await request(api + (register ? '/register' : '/login'), 'POST',
        { username, password, ...(register && { proof }) });
      const { user } = await response.json() as Session;
      if (!user) throw new Error('Missing user');
      onLogin(user);
    } catch (error) {
      setNotice(message(error));
      if (error instanceof RequestError && error.code === 'signup_verification_failed') {
        setProof(''); setProofRetry(value => value + 1);
      }
    }
    finally { setBusy(false); }
  }
  const oauth = (Object.keys(providerNames) as (keyof Providers)[]).filter(provider => providers[provider]);
  return <Modal title={register ? '注册 Progress' : '登录 Progress'} onClose={() => { if (!busy) close(); }}>
    <form className="hosted-account-form hosted-auth" onSubmit={submit}>
      <label className="field"><span>用户名或邮箱</span><input required data-autofocus name="username"
        autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254}
        value={username} onChange={event => setUsername(event.target.value)}/></label>
      <PasswordInput value={password} onChange={setPassword} fresh={register}/>
      {register && <small>密码至少 8 个字符，最多 128 字节。</small>}
      {register && <Suspense fallback={<p role="status">正在加载验证…</p>}>
        <SignupProof key={proofRetry} onVerify={setProof}/>
      </Suspense>}
      {notice && <p role="alert">{notice}</p>}
      <button type="submit" className="button primary" disabled={busy || register && !proof} aria-busy={busy}>
        {register ? busy ? '正在注册…' : '注册' : busy ? '正在登录…' : '登录'}
      </button>
      {!register && !!oauth.length && <>
        <p className="hosted-oauth-divider"><span>或</span></p>
        <div className="hosted-oauth">
          {oauth.map(provider => <a key={provider} className="button secondary" href={`${api}/oauth/${provider}/start`}>
            {provider === 'google' ? <Chrome size={16}/> : <Github size={16}/>}
            使用 {providerNames[provider]} 登录
          </a>)}
        </div>
      </>}
      {switchMode && <button type="button" className="text-button" disabled={busy} onClick={switchMode}>
        {register ? '返回登录' : '注册账号'}
      </button>}
    </form>
  </Modal>;
}

function AccountMenu({ user, busy, onManage, onPassword, onLeave }: {
  user: User; busy: boolean; onManage: () => void; onPassword: () => void; onLeave: LeaveAccount;
}) {
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild>
      <button type="button" className="icon-button toolbar-control" aria-label={`账号 ${user.username}`}
        title={user.username} disabled={busy}><UserRound size={19}/></button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="hosted-account-popover" align="end" sideOffset={6} collisionPadding={12}>
        <DropdownMenu.Label className="hosted-account-identity">
          <strong>{user.username}</strong>
          <span>{user.role === 'admin' ? '管理员' : '普通用户'}{user.email && user.email !== user.username ? ` · ${user.email}` : ''}</span>
        </DropdownMenu.Label>
        {user.role === 'admin' && <DropdownMenu.Item onSelect={onManage}><Users size={16}/>用户管理</DropdownMenu.Item>}
        <DropdownMenu.Item onSelect={onPassword}><KeyRound size={16}/>更改密码</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => onLeave('switch')}><Repeat2 size={16}/>切换账号</DropdownMenu.Item>
        <DropdownMenu.Item className="danger" onSelect={() => onLeave('logout')}><LogOut size={16}/>退出登录</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function SessionActions({ busy, onLeave }: { busy: boolean; onLeave: LeaveAccount }) {
  return <div className="hosted-account-actions">
    <button className="button secondary" disabled={busy} onClick={() => onLeave('switch')}><Repeat2 size={16}/>切换账号</button>
    <button className="button secondary danger" disabled={busy} onClick={() => onLeave('logout')}>
      <LogOut size={16}/>{busy ? '正在退出…' : '退出登录'}
    </button>
  </div>;
}

// The shell can mount before the asynchronous session resolves.
function attachSettings(slot: HTMLSpanElement | null) {
  if (!slot) return;
  const toggle = document.querySelector<HTMLElement>('.xg-settings-toggle');
  if (toggle) {
    toggle.removeAttribute('data-floating');
    slot.append(toggle);
  }
  return () => {
    const button = slot.querySelector<HTMLElement>('.xg-settings-toggle');
    if (button) {
      button.dataset.floating = '';
      document.getElementById('xg-nav')?.after(button);
    }
  };
}

function Guest({ login, register, notice }: { login: () => void; register?: () => void; notice: string }) {
  const [now] = useState(Date.now);
  const [examples] = useState(() => {
    const sample = demoWorkspace(new Date(now));
    return sample.cards.map(card => {
      const instance = sample.instances.find(item => item.id === card.instanceId)!;
      const component = sample.components.find(item => item.manifest.id === instance.componentId)!;
      const metric = localMetrics(component, instance).find(item => item.id === card.metricId)!;
      return { card, component, metric, title: card.title ?? instance.name };
    });
  });
  const [selected, select] = useState<typeof examples[number]>();
  return <main className="hosted-demo">
    <header className="hosted-demo-header">
      <h1 id="sample-title">示例工作区</h1>
      <p>打开卡片看详情，登录后同步自己的进度。</p>
      <div className="hosted-account-actions">
        {register && <button onClick={register} className="button secondary">注册</button>}
        <button onClick={login} className="button primary"><LogIn size={18}/>登录</button>
        <span data-xg-settings-slot ref={attachSettings}/>
      </div>
    </header>
    {notice && <p className="hosted-guest-notice" role="alert">{notice}</p>}
    <section className="hosted-demo-grid" aria-labelledby="sample-title">
      {examples.map((example, index) => {
        const { card, component, title, metric } = example;
        return <div key={card.id} className="xg-null-rig" style={{ '--row': index } as React.CSSProperties}>
          <article className="progress-card hosted-demo-card" style={{ '--accent': card.color } as React.CSSProperties}>
            <header className="card-header">
              <span className="card-icon"><ComponentIcon component={component}/></span>
              <h2><button aria-haspopup="dialog" onClick={() => select(example)}><span>{title}</span><ChevronRight size={16}/></button></h2>
            </header>
            <MetricView metric={metric} renderer={card.renderer} color={card.color} now={now}/>
          </article>
        </div>;
      })}
    </section>
    {selected && <Modal title={selected.title} subtitle={`示例数据 · ${componentName(selected.component)}`} onClose={() => select(undefined)}>
      <div className="modal-body">
        <MetricView metric={selected.metric} renderer={selected.card.renderer} color={selected.card.color} now={now}/>
      </div>
      <div className="modal-actions">
        <button className="button secondary" onClick={() => select(undefined)}>返回示例</button>
        <button className="button primary" onClick={() => { select(undefined); login(); }}>登录工作区</button>
      </div>
    </Modal>}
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
  const [registrationEnabled, setRegistrationEnabled] = useState(false);
  const [workspace, setWorkspace] = useState<Awaited<ReturnType<typeof loadAccountWorkspace>>>();
  const [modal, setModal] = useState<'auth' | 'register' | 'users' | 'password'>();
  const [notice, setNotice] = useState('');
  const [banner, setBanner] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const sessionChanging = useRef(false);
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
      setRegistrationEnabled(session.registration === true);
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
    let active = true;
    const verify = () => {
      if (document.hidden) return;
      void request(api + '/session').then(response => response.json() as Promise<Session>).then(session => {
        if (active && !sessionChanging.current && session.user?.id !== user.id) reset('登录已失效，请登录原账号恢复草稿。');
      }).catch(() => {});
    };
    const timer = window.setInterval(verify, 60000);
    document.addEventListener('visibilitychange', verify);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', verify); };
  }, [user, reset]);
  async function leaveAccount(action: 'logout' | 'switch') {
    if (!user || sessionChanging.current || busy) return;
    sessionChanging.current = true;
    setBanner(''); setBusy(true);
    try {
      try { await workspace?.flush(); } catch {
        const label = action === 'switch' ? '切换账号' : '退出登录';
        if (!window.confirm(`有更改尚未保存到服务器。返回此账号后可以恢复或导出本页草稿。确定${label}？`)) return;
      }
      await request(api + '/logout', 'POST', undefined, { 'X-Progress-Account': user.id });
      reset(action === 'logout' ? '已退出登录。' : '');
      if (action === 'switch') setModal('auth');
    } catch (error) {
      if (error instanceof RequestError && error.code === 'account_changed') {
        reset();
        setUser(undefined);
        setRetry(value => value + 1);
        setBanner('此浏览器已在另一标签页切换账号。');
      } else setBanner(message(error));
    }
    finally { sessionChanging.current = false; setBusy(false); }
  }
  async function resolveDraft(restore: boolean) {
    if (!user || !workspace?.recovery) return;
    setBusy(true);
    try {
      if (restore && !workspace.canRestore) return;
      const initial = restore
        ? await restoreHostedGrants(user.id, upgradeWorkspace(workspace.recovery.workspace))
        : workspace.workspace;
      if (!restore) writeHostedDraft(user.id);
      setWorkspace(current => current === workspace ? { ...workspace, workspace: initial, recovery: undefined } : current);
    } finally { setBusy(false); }
  }
  const sessionActions = <SessionActions busy={busy} onLeave={action => void leaveAccount(action)}/>;
  const account = user && <section className="settings-panel hosted-account-settings">
    <h2>账号</h2>
    <div className="settings-row hosted-account-settings-row">
      <div className="hosted-account-name"><strong>{user.username}</strong>
        <span>{user.role === 'admin' ? '管理员' : '普通用户'}</span></div>
      {sessionActions}
    </div>
    <div className="settings-row hosted-account-settings-row"><strong>账号管理</strong>
      <div className="hosted-account-actions">
        {user.role === 'admin' && <button className="button secondary" onClick={() => setModal('users')}>用户管理</button>}
        <button className="button secondary" onClick={() => setModal('password')}>更改密码</button>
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
    {user === null ? <Guest login={() => setModal('auth')} register={registrationEnabled ? () => setModal('register') : undefined} notice={notice}/> : user && workspace?.recovery
      ? <main className="hosted-demo hosted-state">
        <h1>恢复工作区草稿</h1>
        <p>{workspace.canRestore ? '本机有尚未保存的更改。' : '服务器工作区已更新。可以导出本机草稿，再手动导入所需内容。'}</p>
        {notice && <p role="alert">{notice}</p>}
        <div className="hosted-account-actions">
          <button className="button secondary" disabled={busy} onClick={() => {
            void packageWorkspace(workspace.recovery!.workspace).then(bytes => download('workspace-draft.progresspack', bytes))
              .catch(() => setNotice('草稿导出失败，请重试。'));
          }}>导出草稿</button>
          <button className="button secondary" disabled={busy} onClick={() => {
            if (window.confirm('放弃本机草稿并打开服务器工作区？')) void resolveDraft(false);
            }}>使用服务器版本</button>
          {workspace.canRestore && <button className="button primary" disabled={busy} onClick={() => void resolveDraft(true)}>恢复草稿</button>}
        </div>
        <div className="hosted-workspace-session">{sessionActions}</div>
      </main> : user && workspace
      ? <Suspense fallback={<main className="hosted-demo hosted-state"><p role="status">正在打开工作区…</p></main>}>
        <App key={user.id} initialWorkspace={workspace.workspace} initialUiStyle={uiStyle} hosted={{
        accountId: user.id,
        persist: workspace.persist,
        settings: account,
        menu: <AccountMenu user={user} busy={busy} onManage={() => setModal('users')} onPassword={() => setModal('password')} onLeave={action => void leaveAccount(action)}/>,
      }}/></Suspense>
      : <main className="hosted-demo hosted-state"><p role={notice ? 'alert' : 'status'}>{notice || '正在加载工作区…'}</p>
        {notice && <button className="button secondary" disabled={busy} onClick={() => setRetry(value => value + 1)}>重试</button>}
        {user && <div className="hosted-workspace-session">{sessionActions}</div>}</main>}
    {(modal === 'auth' || modal === 'register') && <AuthDialog key={modal} register={modal === 'register'} providers={providers}
      close={() => setModal(undefined)} switchMode={registrationEnabled ? () => setModal(modal === 'register' ? 'auth' : 'register') : undefined}
      onLogin={value => { setModal(undefined); setUser(value); }}/>}
    {modal === 'users' && user?.role === 'admin' && <UserManagement close={() => setModal(undefined)}/>}
    {modal === 'password' && user && <ChangePassword close={() => setModal(undefined)} onChange={() => reset('密码已更改，请重新登录。')}/>}
  </>;
}
