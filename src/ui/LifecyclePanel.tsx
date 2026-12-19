import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CalendarDays, ChevronRight, FileInput, FileOutput, Plus, Trash2 } from 'lucide-react';
import {
  actionDate, dateFields, daysBetween, deadlineDate, isAutomatic, isLifecycleDate, lifecycleStatus, lifecycleTimeline, localDay, occurrenceAt,
  newLifecycleItem, priorities, readLifecycleImport, readLifecycleItem, recurrenceModes, renewalModes, verificationStates,
  type ItemInput, type LifecycleBook, type LifecycleCommand, type LifecycleImport, type LifecycleItem, type Occurrence,
} from '../core/lifecycle';
import { loadLifecycle, saveLifecycle } from '../core/lifecycleStorage';
import { download } from '../core/storage';
import { uid } from '../core/model';
import { Modal } from './shared';
import { dateLabels, displayMoney, errorText, LifecycleEdit, LifecycleResolve, priorityLabels, recurrenceLabels, renewalLabels, titleForOutcome, verificationLabels } from './LifecycleForms';
import { EXIT_DURATION, motionTokens } from './motion';
import './lifecycle.css';

const filters = [
  ['priority', '待处理'], ['all', '全部事项'], ['recurring', '周期'], ['verify', '待确认'],
  ['timeline', '时间线'], ['reminders', '提醒'], ['archive', '已归档'],
] as const;
type Filter = typeof filters[number][0];
type Card = { item: LifecycleItem; today: string; cycles: Occurrence[]; primary?: Occurrence; next?: Occurrence; status: string; action: string | null; verify: boolean };
const statuses: Record<string, string> = {
  due: '今天处理', overdue: '已逾期', expired: '已失效', actionable: '窗口已开放', upcoming: '即将处理',
  active: '有效', undated: '日期待补全', completed: '已处理', paused: '已暂停', archived: '已归档',
};
const severity: Record<string, number> = { expired: 0, overdue: 0, due: 1, actionable: 2, upcoming: 3, active: 4, undated: 5, paused: 6, completed: 7, archived: 8 };
const amountOrNull = (amount: number | null, currency: string) => amount === null ? '待确认' : displayMoney(amount, currency);
const pct = (date: string, start: string, length: number) => Math.max(0, Math.min(100, 100 * daysBetween(start, date) / length));

function mapCards(book: LifecycleBook, now: Date): Card[] {
  const byItem = new Map<string, Occurrence[]>();
  for (const cycle of book.occurrences) {
    const list = byItem.get(cycle.itemId);
    if (list) list.push(cycle);
    else byItem.set(cycle.itemId, [cycle]);
  }
  return book.items.map(item => {
    const today = localDay(now, item.timezone), cycles = byItem.get(item.id) ?? [];
    const pending = cycles.filter(cycle => !cycle.resolution);
    const primary = pending[0] ?? cycles.at(-1);
    const action = primary ? actionDate(primary.dates) : actionDate(item.dates);
    const following = isAutomatic(item.recurrence) ? occurrenceAt(item, item.nextPeriod) : undefined;
    const next = pending.find(cycle => cycle !== primary && cycle.generation === item.generation &&
      (deadlineDate(cycle.dates) ?? actionDate(cycle.dates) ?? '') >= today);
    return {
      item, today, cycles, primary, action,
      next: next ?? (following && isLifecycleDate(actionDate(following.dates)) ? following : undefined),
      status: item.management === 'active' ? primary ? lifecycleStatus(primary, today) : 'undated' : item.management,
      verify: item.verification !== 'verified' || Boolean(item.missing) || !action,
    };
  }).sort((a, b) => severity[a.status] - severity[b.status] || (a.action ?? '9999').localeCompare(b.action ?? '9999') ||
    priorities.indexOf(a.item.priority) - priorities.indexOf(b.item.priority) || a.item.name.localeCompare(b.item.name));
}

function adjustDate(card: Card) {
  const dates = card.primary?.dates;
  if (dates?.window && dates.window <= card.today) return deadlineDate(dates) ?? dates.window;
  return card.action;
}

function distance(today: string, date: string) {
  const days = daysBetween(today, date);
  if (days === 0) return '今天';
  return days > 0 ? `还有 ${days} 天` : `已过去 ${-days} 天`;
}
function currentDescription(card: Card) {
  const dates = card.primary?.dates;
  if (!dates) return '';
  const date = adjustDate(card);
  if (!date) return '';
  const label = Object.entries(dates).find(([key, value]) => key !== 'start' && value === date)?.[0] as keyof typeof dateLabels | undefined;
  return `${label ? dateLabels[label] + ' ' : ''}${date}`;
}

function LifecyclePeriod({ card }: { card: Card }) {
  const dates = card.primary?.dates ?? card.item.dates;
  const end = dates.expiry ?? dates.due ?? dates.grace, start = dates.start;
  const length = start && end ? daysBetween(start, end) : 0;
  if (!start || !end || length <= 0) return null;
  const used = pct(card.today, start, length);
  const elapsed = Math.max(0, Math.min(daysBetween(start, card.today), length));
  return <div className="lifecycle-period">
    <div className="lifecycle-track" role="progressbar" aria-label="有效期进度" aria-valuenow={Math.round(used)}
      aria-valuetext={`已过 ${elapsed} 天，共 ${length} 天`}>
      {dates.window && <span className="lifecycle-track-window" style={{ insetInlineStart: `${pct(dates.window, start, length)}%` }}/>}
      <span className="lifecycle-track-used" style={{ width: `${used}%` }}/>
    </div>
    <div><span>已过 {elapsed} 天</span>{dates.window && <span>窗口 {dates.window}</span>}<span>{distance(card.today, end)}</span></div>
  </div>;
}

function DeleteActions({ busy, cancel, confirm }: { busy: boolean; cancel: () => void; confirm: () => void }) {
  return <>
    {/* Modal captures bare 取消 as a request to close the whole dialog. */}
    <button type="button" className="button secondary" disabled={busy} onClick={cancel}>取消<span hidden>删除</span></button>
    <button type="button" className="button secondary danger" disabled={busy} onClick={confirm}>确认删除</button>
  </>;
}

export async function collapseLifecycleRows(rows: HTMLElement[]) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  await Promise.allSettled(rows.map(async row => {
    const content = row.firstElementChild;
    if (!content || !row.animate) return;
    const height = row.getBoundingClientRect().height;
    const drop = content.animate([
      { transform: 'translateY(0)', opacity: 1 },
      { transform: 'translateY(18px)', opacity: 0 },
    ], { duration: motionTokens.surfaceResize, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
    const collapse = row.animate([{ height: height + 'px' }, { height: '0px' }], {
      delay: motionTokens.surfaceResize, duration: EXIT_DURATION,
      easing: motionTokens.easeOut, fill: 'forwards',
    });
    await Promise.allSettled([drop.finished, collapse.finished]);
  }));
}

function LifecycleDetails({ card, close, edit, resolve, command }: {
  card: Card; close: () => void; edit: () => void; resolve: (id: string) => void; command: (command: LifecycleCommand) => Promise<void>;
}) {
  const { item, primary, status, cycles } = card;
  const android = typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android';
  const dates = primary?.dates ?? item.dates;
  const [confirmDelete, setConfirmDelete] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const history = cycles.flatMap(cycle => [
    ...(cycle.priorResolutions?.map(record => ({ cycle, record, reopened: true })) ?? []),
    ...(cycle.resolution ? [{ cycle, record: cycle.resolution, reopened: false }] : []),
  ]).sort((a, b) => b.record.recordedAt.localeCompare(a.record.recordedAt));
  const pending = cycles.filter(cycle => !cycle.resolution&& ((actionDate(cycle.dates) ?? '') <= card.today || cycle.id === primary?.id || cycle.id === card.next?.id));

  async function run(action: LifecycleCommand) {
    setBusy(true);
    setError('');
    try { await command(action); if (action.action === 'delete') close(); }
    catch (cause) { setError(errorText(cause, '无法保存，请重试。')); }
    finally { setBusy(false); }
  }

  return <Modal title={item.name} wide onClose={() => { if (!busy) close(); }}>
    <div className="modal-body lifecycle-detail">
      <div className="lifecycle-detail-meta">
        <span className="lifecycle-status" data-state={status}>{statuses[status]}</span>
        <span>{priorityLabels[priorities.indexOf(item.priority)]}优先级</span>
        {[item.category, item.provider].filter(Boolean).map((label, index) => <span key={index}>{label}</span>)}
      </div>
      <LifecyclePeriod card={card}/>
      <section><h3>当前周期</h3>
        <dl>{dateFields.map(key => <div key={key}><dt>{dateLabels[key]}</dt><dd>{dates[key] ?? '—'}{dates[key] && key !== 'start' && <small>{distance(card.today, dates[key])}</small>}</dd></div>)}
          <div><dt>时区</dt><dd>{item.timezone}</dd></div>
          <div><dt>周期</dt><dd>{recurrenceLabels[recurrenceModes.indexOf(item.recurrence.mode)]}{item.recurrence.interval > 1 ? ` · 间隔 ${item.recurrence.interval}` : ''}</dd></div>
          {card.next && <div><dt>下一周期</dt><dd>{deadlineDate(card.next.dates) ?? actionDate(card.next.dates) ?? '—'}</dd></div>}
        </dl>
      </section>
      <section><h3>费用与来源</h3>
        <dl>
          <div><dt>参考金额</dt><dd>{amountOrNull(item.amount, item.currency)}</dd></div>
          <div><dt>续期方式</dt><dd>{item.renewalMode ? renewalLabels[renewalModes.indexOf(item.renewalMode)] : '待确认'}</dd></div>
          <div><dt>自动续费</dt><dd>{item.autoRenew === null ? '待确认' : item.autoRenew ? '开启' : '关闭'}</dd></div>
          {item.url && <div><dt>管理链接</dt><dd><a href={item.url} target="_blank" rel="noopener noreferrer">打开管理页面</a></dd></div>}
          <div><dt>验证状态</dt><dd>{verificationLabels[verificationStates.indexOf(item.verification)]}</dd></div>
          <div><dt>最后验证</dt><dd>{item.verifiedOn ?? '—'}</dd></div>
          <div><dt>来源</dt><dd>{item.source || '尚未记录'}</dd></div>
        </dl>
        {item.missing && <p className="notice">待确认 · {item.missing}</p>}
        {item.notes && <p className="lifecycle-note">{item.notes}</p>}
      </section>
      {item.management === 'active' && pending.length > 0 && <section><h3>待处理周期</h3><ul className="lifecycle-detail-list">
        {pending.map(cycle => <li key={cycle.id}><span>{deadlineDate(cycle.dates) ?? actionDate(cycle.dates) ?? '尚无日期'} <small>{statuses[lifecycleStatus(cycle, card.today)]}</small></span>
          <button className="button secondary" disabled={busy} onClick={() => resolve(cycle.id)}>登记处理</button></li>)}
      </ul></section>}
      <section><h3>处理历史</h3>{history.length ? <ul className="lifecycle-detail-list">{history.map(({ cycle, record, reopened }, index) => {
        const canReopen = !reopened && item.management === 'active' && !(record.outcome === 'renewed' && item.recurrence.mode === 'manual' && cycle.generation !== item.generation);
        return <li key={`${cycle.id}:${index}`}><div>
          <strong>{titleForOutcome(record.outcome)}{reopened && ' · 已重新打开'}</strong>{record.amount !== null && <span> · {displayMoney(record.amount, cycle.currency)}</span>}
          <small>{new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: cycle.timezone }).format(new Date(record.occurredAt))} · {cycle.timezone}</small>
          {(deadlineDate(cycle.dates) ?? actionDate(cycle.dates)) && <small>周期日期 {deadlineDate(cycle.dates) ?? actionDate(cycle.dates)}</small>}
          {record.notes && <p className="lifecycle-note">{record.notes}</p>}
        </div>{canReopen && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'reopen', id: cycle.id })}>重新打开</button>}</li>;
      })}</ul> : <p className="lifecycle-muted">暂无处理记录</p>}</section>
      <section><h3>提醒规则</h3>{item.reminders.length ? <ul className="lifecycle-rule-list">{item.reminders.map(rule =>
        <li key={`${rule.anchor}:${rule.days}`}>{dateLabels[rule.anchor]}{rule.days ? `前 ${rule.days} 天` : '当天'}{!item.dates[rule.anchor] && ' · 缺少基准日期'}</li>)}</ul> : <p className="lifecycle-muted">暂无规则</p>}</section>
      <details className="advanced-details lifecycle-management">
        <summary>事项管理</summary>
        {confirmDelete && !android ? <div className="xg-null-rig lifecycle-delete" data-delete-id={item.id}>
          <div>
            <p>将永久删除该事项、处理历史和提醒。</p>
            <div className="lifecycle-actions">
              <DeleteActions busy={busy} cancel={() => setConfirmDelete(false)} confirm={() => void run({ action: 'delete', id: item.id })}/>
            </div>
          </div>
        </div> : <div className="lifecycle-actions">
          {item.management !== 'archived' && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'manage', id: item.id, management: 'archived' })}>归档</button>}
          <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'manage', id: item.id, management: item.management === 'active' ? 'paused' : 'active' })}>
            {item.management === 'active' ? '暂停' : '重新激活'}
          </button>
          <button className="button secondary danger" disabled={busy} onClick={() => setConfirmDelete(true)}>删除</button>
        </div>}
        {android && confirmDelete && <div className="lifecycle-delete"><p>将永久删除该事项、处理历史和提醒。</p><div className="lifecycle-actions">
          <button className="button secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>保留事项</button>
          <button className="button secondary danger" disabled={busy} onClick={() => void run({ action: 'delete', id: item.id })}>确认删除</button>
        </div></div>}
      </details>
      {error && <p role="alert" className="notice error-notice">{error}</p>}
    </div>
    <div className="modal-actions">
      <button className="button secondary" disabled={busy} onClick={edit}>编辑事项</button>
      {primary && !primary.resolution && item.management === 'active' && <button className="button primary" disabled={busy} onClick={() => resolve(primary.id)}>登记当前周期</button>}
    </div>
  </Modal>;
}

export function LifecyclePanel({ account }: { account?: string }) {
  const [book, setBook] = useState<LifecycleBook>(), [now, setNow] = useState(() => new Date());
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<Filter>('priority'), [range, setRange] = useState<number | null>(90);
  const [selection, select] = useState<string>(), [edit, setEdit] = useState<{ initial: ItemInput; existing: boolean }>();
  const [resolution, setResolution] = useState<string>(), [imported, setImported] = useState<LifecycleImport>();
  const [importError, setImportError] = useState(''), [reminderHistory, setReminderHistory] = useState(false), [busy, setBusy] = useState(false);
  const android = typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android';
  const [deleting, setDeleting] = useState<string>();
  const panel = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null), request = useRef(0), writing = useRef(false);

  async function refresh() {
    if (writing.current) return;
    const serial = ++request.current;
    try {
      const result = await loadLifecycle(account);
      if (serial !== request.current) return;
      setBook(result);
      setNow(new Date());
      setError('');
    } catch (cause) {
      if (serial === request.current) setError(errorText(cause, '无法加载控制面板，请重试。'));
    }
  }

  useEffect(() => {
    void refresh();
    const update = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    const storage = (event: StorageEvent) => { if (!account && event.key === 'progress.lifecycle.v1') update(); };
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', update);
    return () => {
      request.current++;
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', update);
    };
  }, [account]);

  async function command(change: LifecycleCommand) {
    if (!book || writing.current) throw new Error('请等当前保存完成。');
    writing.current = true;
    setBusy(true);
    setNotice('');
    request.current++;
    try {
      const result = await saveLifecycle(account, book.revision, change);
      if (!android && change.action === 'delete') {
        const rows = Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-delete-id]') ?? []);
        await collapseLifecycleRows(rows.filter(row => row.dataset.deleteId === change.id));
        setDeleting(undefined);
      }
      setBook(result);
      setNow(new Date());
      setError('');
      if (change.action === 'import') {
        const count = result.items.length - book.items.length;
        setNotice(count ? `已导入 ${count} 个事项。` : '没有新增事项。已有事项和曾导入的编号已跳过。');
      } else if (change.action === 'resolve') setNotice('已记录处理结果。');
    } catch (cause) {
      writing.current = false;
      if (typeof cause === 'object' && cause && 'code' in cause && cause.code === 'revision_changed') await refresh();
      throw cause;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const cards = useMemo(() => book ? mapCards(book, now) : [], [book, now]);
  const active = cards.filter(card => card.item.management === 'active' && card.status !== 'completed');
  const dueIn = (days: number) => active.filter(card => card.cycles.some(cycle => !cycle.resolution &&
    [cycle.dates.window, deadlineDate(cycle.dates)].some(date => date && date >= card.today && daysBetween(card.today, date) <= days))).length;
  const overdue = active.filter(card => card.status === 'overdue' || card.status === 'expired');
  const actionable = active.filter(card => card.cycles.some(cycle => lifecycleStatus(cycle, card.today) === 'actionable'));
  const verify = cards.filter(card => card.verify && card.item.management !== 'archived');
  const reminderInbox = book?.reminders.filter(reminder => !reminder.acknowledgedAt).length ?? 0;
  const timeline = useMemo(() => filter === 'timeline' ? cards.filter(card => card.item.management === 'active')
    .flatMap(card => lifecycleTimeline(card.item, card.cycles, card.today, range)).sort((a, b) => a.date.localeCompare(b.date) || a.item.name.localeCompare(b.item.name)) : [], [cards, filter, range]);
  const visible = filter === 'verify' ? verify : cards.filter(card => {
    if (filter === 'archive') return card.item.management === 'archived';
    if (card.item.management === 'archived') return false;
    if (filter === 'recurring') return card.item.recurrence.mode !== 'none';
    if (filter === 'priority') return severity[card.status] <= severity.upcoming;
    return true;
  });
  if (filter === 'priority') visible.sort((a, b) =>
    (a.action ?? '9999').localeCompare(b.action ?? '9999') || severity[a.status] - severity[b.status]);
  const selected = cards.find(card => card.item.id === selection);
  const occurrence = selected?.cycles.find(cycle => cycle.id === resolution);
  const itemNames = new Map(cards.map(card => [card.item.id, card.item.name]));
  const reminders = (book?.reminders ?? []).filter(reminder => Boolean(reminder.acknowledgedAt) === reminderHistory)
    .sort((a, b) => b.scheduledOn.localeCompare(a.scheduledOn));

  async function importFile(file: File) {
    setImportError('');
    setNotice('');
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('文件超过 2 MB。');
      setImported(readLifecycleImport(JSON.parse(await file.text())));
    } catch (cause) {
      setImportError(cause instanceof SyntaxError ? '文件不是有效的 JSON。' : errorText(cause, '无法读取文件。'));
    }
  }
  async function exportItems() {
    if (!book?.items.length) return;
    try {
      const document: LifecycleImport = { format: 'progress/lifecycle-items/v1', items: book.items.map(readLifecycleItem) };
      await download('progress-lifecycle-items.json', new TextEncoder().encode(JSON.stringify(document, null, 2)));
    } catch { setError('导出事项失败，请重试。'); }
  }
  function startEdit(item?: LifecycleItem) {
    setEdit({ initial: item ? readLifecycleItem(item) : newLifecycleItem(uid()), existing: Boolean(item) });
  }

  return <section ref={panel} className="lifecycle-panel" aria-label="控制面板">
    <div className="lifecycle-top">
      <div className="lifecycle-date"><CalendarDays size={17}/><time dateTime={localDay(now)}>{localDay(now)}</time><span>洛杉矶</span></div>
      <div className="lifecycle-actions">
        <button className="button primary" disabled={!book} onClick={() => startEdit()}><Plus size={17}/>新建事项</button>
      </div>
    </div>
    {error && <p role="alert" className="notice error-notice">{error}<button onClick={() => void refresh()}>重新加载</button></p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {!book && !error && <p role="status" className="lifecycle-muted">正在载入事项…</p>}
    {book && <>
      <dl className="lifecycle-summary">
        {([['活跃', active.length], ['7 天内', dueIn(7)], ['30 天内', dueIn(30)], ['窗口开放', actionable.length], ['已逾期', overdue.length], ['待确认', verify.length]] as const).map(([label, count]) =>
          <div key={label} data-warning={label === '已逾期' && count > 0}><dt>{label}</dt><dd>{count}</dd></div>)}
      </dl>
      <nav className="lifecycle-tabs" aria-label="事项视图">
        {filters.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => { setDeleting(undefined); setFilter(value); }}>
          {value === 'reminders' && <Bell size={15}/>} {label}{value === 'reminders' && reminderInbox > 0 && <span>{reminderInbox}</span>}
        </button>)}
      </nav>
      {filter === 'timeline' ? <>
        <div className="lifecycle-options"><label>未来范围 <select value={String(range)} onChange={e => setRange(e.target.value === 'null' ? null : Number(e.target.value))}>
          <option value="30">30 天</option><option value="90">90 天</option><option value="365">365 天</option><option value="null">所有事项</option>
        </select></label>{range === null && <small>循环事项展开至未来一年</small>}</div>
        <ol className="lifecycle-list">{timeline.map(entry => <li key={`${entry.occurrence.id}:${entry.kind}`}>
          <button className="lifecycle-list-row" onClick={() => select(entry.item.id)}>
            <time dateTime={entry.date}>{entry.date}</time><strong>{entry.item.name}</strong><span>{dateLabels[entry.kind]}</span><ChevronRight size={16}/>
          </button>
        </li>)}</ol>
        {!timeline.length && <p className="lifecycle-empty">所选范围内暂无事件</p>}
      </> : filter === 'reminders' ? <>
        <div className="lifecycle-options"><label className="choice"><input type="checkbox" checked={reminderHistory} onChange={e => setReminderHistory(e.target.checked)}/>查看已读提醒</label>
          <small>{account ? '由服务器生成站内提醒' : '在本机打开控制面板时检查提醒'}</small>
        </div>
        <ul className="lifecycle-list">{reminders.map(reminder => <li className="lifecycle-reminder-row" key={reminder.id}>
          <button className="lifecycle-list-row" onClick={() => select(reminder.itemId)}>
            <div><strong>{itemNames.get(reminder.itemId)}</strong><small>{dateLabels[reminder.anchor]}{reminder.days ? `前 ${reminder.days} 天` : '当天'}</small></div>
            <time dateTime={reminder.scheduledOn}>{reminder.scheduledOn}</time><ChevronRight size={16}/>
          </button>
          {!reminder.acknowledgedAt && <button className="button secondary" disabled={busy} onClick={() => void command({ action: 'acknowledge', id: reminder.id }).catch(cause => setError(errorText(cause, '无法标记已读。')))}>标为已读</button>}
        </li>)}</ul>
        {!reminders.length && <p className="lifecycle-empty">{reminderHistory ? '暂无已读提醒' : '暂无未读提醒'}</p>}
      </> : <>
        <ul className="lifecycle-list">{visible.map(card => {
          const id = card.item.id;
          const openItem = (
            <button className="lifecycle-list-row" onClick={() => select(card.item.id)}>
              <div><strong>{card.item.name}</strong><small>{(filter === 'verify' ? card.item.missing || verificationLabels[verificationStates.indexOf(card.item.verification)] : currentDescription(card)) || (card.item.provider !== card.item.name ? card.item.provider : '') || card.item.category}</small>
                {filter === 'recurring' && card.next && <small>下一周期 · {deadlineDate(card.next.dates) ?? actionDate(card.next.dates)}</small>}
              </div>
              <span className="lifecycle-status" data-state={card.status}>{statuses[card.status]}</span><ChevronRight size={16}/>
            </button>
          );
          if (android) return <li key={id}>{openItem}</li>;
          return <li key={id} className="xg-null-rig" data-delete-id={id}>
            {deleting === id ? <div className="lifecycle-row-confirm">
              <strong>永久删除「{card.item.name}」及其历史和提醒？</strong>
              <DeleteActions busy={busy} cancel={() => setDeleting(undefined)} confirm={() => {
                void command({ action: 'delete', id }).catch(cause => setError(errorText(cause, '无法删除，请重试。')));
              }}/>
            </div> : <div className="lifecycle-managed-row">
              {openItem}
              <button className="icon-button danger" aria-label={`删除 ${card.item.name}`} disabled={busy} onClick={() => setDeleting(id)}>
                <Trash2 size={17}/>
              </button>
            </div>}
          </li>;
        })}</ul>
        {!visible.length && <div className="lifecycle-empty">
          <p>{!cards.length ? '还没有事项' : filter === 'priority' ? '当前没有需要处理的事项' : '此视图暂无事项'}</p>
          {!!cards.length && filter === 'priority' && <button className="text-button" onClick={() => setFilter('all')}>查看全部事项</button>}
        </div>}
      </>}
      <footer className="lifecycle-data">
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void importFile(file);
        }}/>
        <button className="text-button" onClick={() => fileInput.current?.click()}><FileInput size={16}/>导入事项</button>
        <button className="text-button" disabled={!cards.length} onClick={() => void exportItems()}><FileOutput size={16}/>导出事项设置</button>
      </footer>
      {importError && !imported && <p className="notice error-notice" role="alert">{importError}</p>}
    </>}
    {selected && !edit && !resolution && <LifecycleDetails key={selected.item.id} card={selected} close={() => select(undefined)}
      edit={() => startEdit(selected.item)} resolve={setResolution} command={command}/>}
    {edit && <LifecycleEdit {...edit} close={() => setEdit(undefined)} submit={change => {
      if (edit.existing && (!selected || JSON.stringify(readLifecycleItem(selected.item)) !== JSON.stringify(edit.initial))) {
        return Promise.reject(new Error('此事项已被更新。请关闭编辑并查看最新内容。'));
      }
      return command(change);
    }}/>}
    {selected && occurrence && !edit && <LifecycleResolve key={occurrence.id} item={selected.item} occurrence={occurrence} close={() => setResolution(undefined)} submit={command}/>}
    {imported && <Modal title="导入事项" onClose={() => { if (!busy) setImported(undefined); }}>
      <div className="modal-body lifecycle-import"><p>将导入当前{account ? '账号' : '设备'}。相同编号的事项会跳过。</p>
        <ul>{imported.items.map(item => <li key={item.id}>{item.name}</li>)}</ul>
        {importError && <p role="alert" className="notice error-notice">{importError}</p>}
      </div>
      <div className="modal-actions"><button className="button secondary" disabled={busy}>取消</button>
        <button className="button primary" disabled={busy} onClick={() => {
          setImportError('');
          void command({ action: 'import', document: imported }).then(() => { setImported(undefined); setFilter('all'); })
            .catch(cause => setImportError(errorText(cause, '无法导入事项。')));
        }}>导入 {imported.items.length} 个事项</button>
      </div>
    </Modal>}
  </section>;
}
