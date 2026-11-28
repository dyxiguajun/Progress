import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const key = 'progress.server.origin.v1';
let nativeOrigin = '';
export const progressServerChanged = 'progress-server-changed';

export function parseProgressOrigin(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw new Error('请输入完整 HTTPS 服务器地址，地址里无需附带路径。');
  }
  return url.origin;
}

export async function initializeProgressServer() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { value } = await Preferences.get({ key });
    if (value) nativeOrigin = parseProgressOrigin(value);
  } catch { /* An invalid or unavailable preference can be replaced in Settings. */ }
}

export function configuredProgressOrigin() { return nativeOrigin; }

export async function saveProgressOrigin(origin: string) {
  origin = origin ? parseProgressOrigin(origin) : '';
  if (origin === nativeOrigin) return;
  if (origin) await Preferences.set({ key, value: origin });
  else await Preferences.remove({ key });
  nativeOrigin = origin;
  window.dispatchEvent(new Event(progressServerChanged));
}

export async function progressRequest(path: string, options: RequestInit = {}, origin = nativeOrigin): Promise<Response> {
  if (!Capacitor.isNativePlatform()) {
    return fetch(path, { ...options, credentials: 'omit', cache: 'no-store', redirect: 'error', mode: 'same-origin' });
  }
  if (!origin || !path.startsWith('/api/v1/')) throw new Error('请先连接 Progress 服务器。');
  origin = parseProgressOrigin(origin);
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/api/v1/')) throw new Error('服务器路径无效。');
  options.signal?.throwIfAborted();
  const result = await CapacitorHttp.request({
    url: url.href,
    method: options.method ?? 'GET',
    headers: Object.fromEntries(new Headers(options.headers)),
    data: typeof options.body === 'string' ? options.body : undefined,
    connectTimeout: 6000,
    readTimeout: 10000,
    disableRedirects: true,
  });
  options.signal?.throwIfAborted();
  if (result.status >= 300 && result.status < 400) throw new Error('服务器返回重定向。');
  const body = options.method === 'HEAD' || result.status === 204 || result.status === 205
    ? null
    : typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
  if (body && new TextEncoder().encode(body).length > 2 * 1024 * 1024) throw new Error('服务器数据超过 2 MiB。');
  const headers = new Headers();
  for (const [name, value] of Object.entries(result.headers)) {
    if (typeof value === 'string') headers.set(name, value);
  }
  return new Response(body, { status: result.status, headers });
}

export async function probeProgressServer(origin?: string, signal?: AbortSignal) {
  const response = await progressRequest('/api/v1/health', { signal }, origin);
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) throw new Error('服务器未返回 Progress API。');
  const health = await response.json();
  if (health?.service !== 'progress' || health.api !== 1) throw new Error('服务器未提供兼容的 Progress API。');
  return { codex: health.codex === true, tailnet: health.codexAccess === 'tailnet' };
}
