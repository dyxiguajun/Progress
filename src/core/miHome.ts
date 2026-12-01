import { Auth, createConnection, ERR_INVALID_AUTH, getAuth, getStates, type AuthData, type Connection, type HassEntityState } from 'home-assistant-js-websocket';
import { DataSourceError } from './httpResponse';
import { discoverMiHomeDevices, miHomeDeviceMetrics, type MiHomeDevice } from './miHomeDevices';
import { DEFAULT_MI_HOME_REGION, MI_HOME_CALLBACK as callbackKey, type MiHomeRegion } from './miHomeIds';
import type { Instance } from './model';
import { readCredential, saveCredential } from './vault';

const pendingKey = 'progress.mihome.pending';
type Pending = { owner: string; hassUrl: string; folder: string; nonce: string; until: number; region?: MiHomeRegion; connectionId?: string };
type Grant = { auth: AuthData; devices: MiHomeDevice[]; region?: MiHomeRegion };
export type MiHomeDiscovery = { auth: Auth; devices: MiHomeDevice[]; states: Map<string, HassEntityState> };

export function miHomeCallback() {
  return new URLSearchParams(location.search).has(callbackKey);
}

function hassOrigin(input: string) {
  let url: URL;
  try { url = new URL(input.trim()); }
  catch { throw new Error('请输入完整的 Home Assistant 地址。'); }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('请输入 Home Assistant 根地址，地址中无需填写密码或路径。');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) throw new Error('Home Assistant 需要使用 HTTPS 地址。');
  return url.origin;
}

export async function startMiHomeLogin(owner: string, address: string, folder: string, region: MiHomeRegion, connectionId?: string) {
  if (!isSecureContext) throw new Error('请从 HTTPS 或本机回环地址打开 Progress 后再授权。');
  const hassUrl = hassOrigin(address);
  const nonce = crypto.randomUUID();
  const redirectUrl = new URL(location.pathname, location.origin);
  redirectUrl.searchParams.set(callbackKey, nonce);
  const pending: Pending = { owner, hassUrl, folder, nonce, until: Date.now() + 20 * 60 * 1000, region, connectionId };
  sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  await getAuth({ hassUrl, redirectUrl: redirectUrl.href, limitHassInstance: true });
}

let completing: { owner: string; result: Promise<{ auth: Auth; pending: Pending }> } | undefined;
export function finishMiHomeLogin(owner: string) {
  if (completing) return completing.owner === owner ? completing.result : Promise.reject(new Error('Progress 账号已切换，请重新连接。'));
  const result = (async () => {
    const current = new URL(location.href);
    try {
      const raw = sessionStorage.getItem(pendingKey);
      const pending = raw && JSON.parse(raw) as Pending;
      if (!pending || pending.owner !== owner || pending.until <= Date.now() || pending.nonce !== current.searchParams.get(callbackKey)
          || current.searchParams.get('auth_callback') !== '1' || !current.searchParams.get('code')) {
        throw new Error('米家连接授权已取消或过期，请重新连接。');
      }
      try {
        const auth = await getAuth({ hassUrl: pending.hassUrl, limitHassInstance: true });
        return { auth, pending };
      } catch {
        throw new Error('Home Assistant 授权失败。请检查地址与浏览器跨域配置，再重新连接。');
      }
    } finally {
      sessionStorage.removeItem(pendingKey);
      for (const field of [callbackKey, 'auth_callback', 'code', 'state', 'error', 'error_description']) current.searchParams.delete(field);
      history.replaceState(history.state, '', current);
    }
  })().finally(() => { completing = undefined; });
  completing = { owner, result };
  return result;
}

function untilAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readConnection<T>(auth: Auth, read: (connection: Connection) => Promise<T>, signal = AbortSignal.timeout(9000)) {
  const opening = createConnection({ auth, setupRetry: 0, connectTimeout: 6000 });
  let connection: Connection | undefined;
  try {
    connection = await untilAbort(opening, signal);
    return await untilAbort(read(connection), signal);
  } catch (error) {
    if (error === ERR_INVALID_AUTH) throw new DataSourceError('permission', 'Home Assistant 授权已失效，请重新连接米家。');
    if (error instanceof Error) throw error;
    throw new DataSourceError('connection', '无法读取 Home Assistant。请检查地址、权限和网络。');
  } finally {
    if (connection) connection.close();
    else void opening.then(late => late.close()).catch(() => {});
  }
}

export async function discoverMiHome(auth: Auth): Promise<MiHomeDiscovery> {
  return readConnection(auth, async connection => {
    const [devices, entities, states] = await Promise.all([
      connection.sendMessagePromise<Parameters<typeof discoverMiHomeDevices>[0]>({ type: 'config/device_registry/list' }),
      connection.sendMessagePromise<Parameters<typeof discoverMiHomeDevices>[1]>({ type: 'config/entity_registry/list' }),
      getStates(connection),
    ]);
    const readings = new Map(states.map(state => [state.entity_id, state]));
    return { auth, devices: discoverMiHomeDevices(devices, entities, readings), states: readings };
  });
}

const credentialKey = (owner: string, id: string) => `mi-home:${owner}:${id}`;
const grantWrites = new Map<string, Promise<unknown>>();
function updateGrant(key: string, grant: Grant, current = () => true) {
  const write = (grantWrites.get(key) ?? Promise.resolve()).catch(() => {}).then(() => {
    if (current()) return saveCredential(JSON.stringify(grant), key);
  });
  grantWrites.set(key, write);
  const release = () => { if (grantWrites.get(key) === write) grantWrites.delete(key); };
  void write.then(release, release);
  return write;
}
async function readGrant(owner: string, id: string): Promise<Grant> {
  const key = credentialKey(owner, id);
  try {
    await grantWrites.get(key);
    return JSON.parse(await readCredential(key)) as Grant;
  }
  catch { throw new DataSourceError('permission', '这台浏览器尚未授权米家。打开设备连接后重新授权。'); }
}
export async function loadMiHomeConnection(owner: string, id: string, onAddress?: (address: string) => void) {
  const grant = await readGrant(owner, id);
  onAddress?.(grant.auth.hassUrl);
  const discovery = await discoverMiHome(new Auth(grant.auth));
  return { ...discovery, region: grant.region ?? DEFAULT_MI_HOME_REGION };
}
export async function authorizeMiHomeDevices(owner: string, id: string, discovery: MiHomeDiscovery, devices: MiHomeDevice[], region = DEFAULT_MI_HOME_REGION) {
  const previous = await readGrant(owner, id).catch(() => undefined);
  const approved = new Set([...(previous?.devices.map(device => device.device) ?? []), ...devices.map(device => device.device)]);
  const key = credentialKey(owner, id);
  shortReads.delete(key);
  await updateGrant(key, { auth: discovery.auth.data, devices: discovery.devices.filter(device => approved.has(device.device)), region });
}

const shortReads = new Map<string, Promise<{ devices: MiHomeDevice[]; states: Map<string, HassEntityState> }>>();
async function sampleDevices(owner: string, id: string) {
  const key = credentialKey(owner, id);
  let work = shortReads.get(key);
  if (work) return work;
  work = (async () => {
    const grant = await readGrant(owner, id);
    const auth = new Auth(grant.auth, data => {
      if (data && shortReads.get(key) === work) {
        void updateGrant(key, { ...grant, auth: data }, () => shortReads.get(key) === work).catch(() => {});
      }
    });
    const states = await readConnection(auth, getStates);
    const allowed = new Set(grant.devices.flatMap(device => [device.entity, device.remaining, ...(device.properties ?? []).map(property => property.entity)]));
    return { devices: grant.devices, states: new Map(states.filter(state => allowed.has(state.entity_id)).map(state => [state.entity_id, state])) };
  })();
  shortReads.set(key, work);
  const release = () => {
    if (shortReads.get(key) === work) shortReads.delete(key);
  };
  void work.then(release, release);
  return work;
}

export async function fetchMiHomeMetrics(owner: string, instance: Instance, signal: AbortSignal) {
  const id = instance.connectionIds?.[0];
  if (!id) throw new DataSourceError('permission', '米家设备缺少连接，请重新授权。');
  const { devices, states } = await untilAbort(sampleDevices(owner, id), signal);
  const selected = devices.find(device => device.device === instance.config.device);
  if (!selected) throw new DataSourceError('permission', '此设备尚未授权，请从米家设备列表重新选择。');
  const { costSource, rate } = instance.config;
  return miHomeDeviceMetrics({ ...selected, name: instance.name }, states,
    typeof costSource === 'string' && typeof rate === 'number' ? { entity: costSource, rate } : undefined);
}
