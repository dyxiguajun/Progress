import { applyLifecycle, LifecycleError, newLifecycleBook, refreshLifecycle, type LifecycleBook, type LifecycleCommand } from './lifecycle';

const storageKey = 'progress.lifecycle.v1';
const endpoint = '/api/v1/lifecycle';

async function hostedRequest(account: string, update?: { revision: number; command: LifecycleCommand }) {
  const res = await fetch(endpoint, {
    method: update ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
    headers: { 'X-Progress-Account': account, ...(update ? { 'Content-Type': 'application/json' } : {}) },
    body: update ? JSON.stringify(update) : undefined,
  });
  if (res.ok) return await res.json() as LifecycleBook;
  const details = await res.json().catch(() => undefined);
  if (res.status === 409) throw new LifecycleError('事项已在其他页面更新。请核对最新内容后重试。', 'revision_changed');
  if (res.status === 401 || res.status === 403) throw new LifecycleError('账号会话已变更，请重新登录。', 'session_changed');
  if (res.status === 422 && typeof details?.message === 'string') throw new LifecycleError(details.message);
  throw new LifecycleError('控制面板暂时无法连接，请重试。');
}

function readLocal(): LifecycleBook {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) return newLifecycleBook();
  const book = JSON.parse(raw) as LifecycleBook;
  if (book?.schema !== 1 || !Number.isSafeInteger(book.revision) ||
    ![book.items, book.occurrences, book.reminders, book.imported].every(Array.isArray)) {
    throw new LifecycleError('无法读取本机事项。原始数据已保留。');
  }
  return book;
}
function writeLocal(book: LifecycleBook) {
  try { localStorage.setItem(storageKey, JSON.stringify(book)); }
  catch { throw new LifecycleError('本机存储写入失败，请检查可用空间后重试。'); }
}

function localTransaction<T>(operation: () => T): Promise<T> {
  return navigator.locks ? navigator.locks.request(storageKey, () => operation()) : Promise.resolve().then(operation);
}

export async function loadLifecycle(account?: string): Promise<LifecycleBook> {
  if (account) return hostedRequest(account);
  return localTransaction(() => {
    const book = readLocal();
    if (refreshLifecycle(book, new Date())) writeLocal(book);
    return book;
  });
}

export async function saveLifecycle(account: string | undefined, revision: number, command: LifecycleCommand) {
  if (account) return hostedRequest(account, { revision, command });
  return localTransaction(() => {
    const book = readLocal();
    if (book.revision !== revision) throw new LifecycleError('事项已在其他页面更新。请核对最新内容后重试。', 'revision_changed');
    applyLifecycle(book, command, new Date());
    writeLocal(book);
    return book;
  });
}
