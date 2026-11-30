export const lifecycleTimezone = 'America/Los_Angeles';
export const dateFields = ['start', 'window', 'due', 'grace', 'expiry'] as const;
export type DateField = typeof dateFields[number];
export type LifecycleDates = Record<DateField, string | null>;
export const reminderAnchors = ['window', 'due', 'grace', 'expiry'] as const;
export const itemTypes = ['deadline', 'payment', 'renewal', 'term', 'trial', 'coverage', 'eligibility', 'incomplete'] as const;
export const verificationStates = ['verified', 'historical', 'partial', 'unverified'] as const;
export const priorities = ['critical', 'high', 'medium', 'low'] as const;
export const renewalModes = ['manual', 'automatic', 'none'] as const;
export const managementStates = ['active', 'paused', 'archived'] as const;
export const outcomes = ['completed', 'paid', 'renewed', 'moving', 'declined', 'ended'] as const;
export const recurrenceModes = ['none', 'days', 'months', 'years', 'manual'] as const;
export type Recurrence = { mode: typeof recurrenceModes[number]; interval: number; windowDays: number | null };
export type ReminderRule = { anchor: typeof reminderAnchors[number]; days: number };
export type ItemInput = {
  id: string; name: string; category: string; provider: string; type: typeof itemTypes[number];
  dates: LifecycleDates; timezone: string; recurrence: Recurrence; reminders: ReminderRule[];
  priority: typeof priorities[number]; verification: typeof verificationStates[number];
  source: string; verifiedOn: string | null; missing: string; notes: string;
  url: string | null; amount: number | null; currency: string;
  renewalMode: typeof renewalModes[number] | null; autoRenew: boolean | null;
};
export type LifecycleItem = ItemInput & { management: typeof managementStates[number]; generation: number; firstPeriod: number; nextPeriod: number };
export type Resolution = { outcome: typeof outcomes[number]; amount: number | null; occurredAt: string; recordedAt: string; notes: string };
export type Occurrence = {
  id: string; itemId: string; generation: number; period: number; dates: LifecycleDates;
  timezone: string; currency: string; resolution: Resolution | null;
  priorResolutions?: (Resolution & { reopenedAt: string })[];
};
export type LifecycleReminder = {
  id: string; itemId: string; occurrenceId: string; anchor: ReminderRule['anchor']; days: number;
  scheduledOn: string; createdAt: string; acknowledgedAt: string | null;
};
export type LifecycleBook = {
  schema: 1; revision: number; items: LifecycleItem[]; occurrences: Occurrence[]; reminders: LifecycleReminder[]; imported: string[];
};
export type LifecycleImport = { format: 'progress/lifecycle-items/v1'; items: ItemInput[] };
export type LifecycleCommand =
  | { action: 'save'; item: ItemInput }
  | { action: 'import'; document: LifecycleImport }
  | { action: 'manage'; id: string; management: LifecycleItem['management'] }
  | { action: 'delete'; id: string }
  | { action: 'acknowledge'; id: string }
  | { action: 'resolve'; id: string; outcome: Resolution['outcome']; amount: number | null; occurredAt: string | null; notes: string; nextExpiry: string | null }
  | { action: 'reopen'; id: string };

const dayMs = 86_400_000;
const supportedDate = /^\d{4}-\d{2}-\d{2}$/;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const maxLead = 730;
const maxItems = 150;
const maxOccurrences = 50_000;
const maxReminders = 25_000;
const monthSize = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const padded = (n: number) => String(n).padStart(2, '0');
const isoDay = (year: number, month: number, day: number) => `${String(year).padStart(4, '0')}-${padded(month)}-${padded(day)}`;

export function isLifecycleDate(value: unknown): value is string {
  if (typeof value !== 'string' || !supportedDate.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  return year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= monthSize(year, month);
}

export function addDays(day: string, offset: number) {
  const shifted = new Date(Date.parse(day + 'T00:00:00Z') + offset * dayMs);
  return isoDay(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

export function addMonths(day: string, offset: number) {
  const [year, month, date] = day.split('-').map(Number);
  const months = year * 12 + month - 1 + offset;
  const nextYear = Math.floor(months / 12), nextMonth = months % 12 + 1;
  return isoDay(nextYear, nextMonth, Math.min(date, monthSize(nextYear, nextMonth)));
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / dayMs);

const dateFormats = new Map<string, Intl.DateTimeFormat>();
export function localDay(now: Date, timezone = lifecycleTimezone) {
  let format = dateFormats.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    if (dateFormats.size >= 128) dateFormats.clear();
    dateFormats.set(timezone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export const blankDates = (): LifecycleDates => ({ start: null, window: null, due: null, grace: null, expiry: null });
export const newLifecycleBook = (): LifecycleBook => ({ schema: 1, revision: 0, items: [], occurrences: [], reminders: [], imported: [] });
export const newLifecycleItem = (id: string): ItemInput => ({
  id, name: '', category: '', provider: '', type: 'deadline', dates: blankDates(), timezone: lifecycleTimezone,
  recurrence: { mode: 'none', interval: 1, windowDays: null }, reminders: [], priority: 'medium',
  verification: 'unverified', source: '', verifiedOn: null, missing: '', notes: '', url: null,
  amount: null, currency: 'USD', renewalMode: null, autoRenew: null,
});

export class LifecycleError extends Error {
  constructor(message: string, readonly code = 'invalid_lifecycle') { super(message); }
}
function invalid(message: string): never { throw new LifecycleError(message); }
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('数据格式无效。');
  return value as Record<string, unknown>;
}
function option<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (typeof value !== 'string' || !options.includes(value as T)) invalid(`${label}无效。`);
  return value as T;
}
function text(value: unknown, maximum: number, label: string, required = false) {
  if (typeof value !== 'string' || value.trim().length > maximum || (required && !value.trim())) invalid(`请检查${label}。`);
  return value.trim();
}
function integer(value: unknown, minimum: number, maximum: number, label: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) invalid(`${label}须在 ${minimum} 到 ${maximum} 之间。`);
  return value;
}
function optionalDate(value: unknown, label: string) {
  if (value === null || isLifecycleDate(value)) return value;
  return invalid(`请检查${label}的日期。`);
}
function money(value: unknown) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e9) invalid('请检查金额。');
  return value;
}
function identifier(value: unknown) {
  if (typeof value !== 'string' || !idPattern.test(value)) invalid('事项编号无效。');
  return value;
}

export function isAutomatic(recurrence: Recurrence) {
  return recurrence.mode === 'days' || recurrence.mode === 'months' || recurrence.mode === 'years';
}

export function readLifecycleItem(value: unknown): ItemInput {
  const obj = record(value), rawDates = record(obj.dates), rawRecurrence = record(obj.recurrence);
  const dates = Object.fromEntries(dateFields.map(key => [key, optionalDate(rawDates[key], '时间节点')])) as LifecycleDates;
  const chronological = [dates.window, dates.due, dates.grace].filter((day): day is string => day !== null);
  if (chronological.some((day, index) => index > 0 && day < chronological[index - 1]) ||
      dates.expiry && [dates.start, dates.window, dates.due].some(day => day !== null && day > dates.expiry!)) {
    invalid('请检查时间节点的先后顺序。');
  }
  const timezone = text(obj.timezone, 80, '时区', true);
  try { localDay(new Date(0), timezone); } catch { invalid('请输入有效的 IANA 时区，例如 America/Los_Angeles。'); }
  const mode = option(rawRecurrence.mode, recurrenceModes, '周期类型');
  const recurrence = {
    mode, interval: isAutomatic({ mode, interval: 1, windowDays: null }) ? integer(rawRecurrence.interval, 1, 365, '周期长度') : 1,
    windowDays: mode === 'manual' && rawRecurrence.windowDays != null ? integer(rawRecurrence.windowDays, 0, maxLead, '续期窗口天数') : null,
  };
  if (isAutomatic(recurrence) && !actionDate(dates)) invalid('固定周期至少需要一个窗口、处理、宽限或失效日期。');
  if (!Array.isArray(obj.reminders) || obj.reminders.length > 24) invalid('每个事项最多设置 24 条提醒。');
  const reminders = [...new Map(obj.reminders.map(value => {
    const rule = record(value);
    const anchor = option(rule.anchor, reminderAnchors, '提醒基准'), days = integer(rule.days, 0, maxLead, '提前天数');
    return [`${anchor}:${days}`, { anchor, days }] as const;
  })).values()];
  const currency = text(obj.currency, 3, '币种', true).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) invalid('请输入三字母币种代码。');
  const url = obj.url === null ? null : text(obj.url, 2000, '管理链接', true);
  if (url) {
    try {
      const parsed = new URL(url);
      if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error();
    } catch { invalid('请输入不含登录凭据的 HTTP 或 HTTPS 链接。'); }
  }
  const autoRenew = obj.autoRenew;
  if (autoRenew !== null && typeof autoRenew !== 'boolean') invalid('自动续费状态无效。');
  return {
    id: identifier(obj.id), name: text(obj.name, 160, '名称', true), category: text(obj.category, 80, '分类'),
    provider: text(obj.provider, 120, '服务商'), type: option(obj.type, itemTypes, '事项类型'), dates, timezone, recurrence, reminders,
    priority: option(obj.priority, priorities, '优先级'), verification: option(obj.verification, verificationStates, '验证状态'),
    source: text(obj.source, 500, '数据来源'), verifiedOn: optionalDate(obj.verifiedOn, '最后验证'),
    missing: text(obj.missing, 500, '待确认信息'), notes: text(obj.notes, 4000, '备注'),
    url, amount: money(obj.amount), currency, renewalMode: obj.renewalMode === null ? null : option(obj.renewalMode, renewalModes, '续期方式'),
    autoRenew,
  };
}

export function readLifecycleImport(value: unknown): LifecycleImport {
  const obj = record(value);
  if (obj.format !== 'progress/lifecycle-items/v1' || !Array.isArray(obj.items) || !obj.items.length || obj.items.length > maxItems) invalid('请选择有效的事项导入文件。');
  const items = obj.items.map(readLifecycleItem);
  if (new Set(items.map(item => item.id)).size !== items.length) invalid('导入文件包含重复事项编号。');
  return { format: 'progress/lifecycle-items/v1', items };
}

export const actionDate = (dates: LifecycleDates) => dates.window ?? dates.due ?? dates.expiry ?? dates.grace;
export const deadlineDate = (dates: LifecycleDates) => dates.due ?? dates.expiry ?? dates.grace;

function periodDate(day: string, recurrence: Recurrence, period: number) {
  if (!period) return day;
  if (recurrence.mode === 'days') return addDays(day, period * recurrence.interval);
  return addMonths(day, period * recurrence.interval * (recurrence.mode === 'years' ? 12 : 1));
}

export function occurrenceAt(item: LifecycleItem, period: number): Occurrence {
  return {
    id: `${item.id}:${item.generation}:${period}`, itemId: item.id, generation: item.generation, period,
    dates: Object.fromEntries(dateFields.map(key => [key, item.dates[key] ? periodDate(item.dates[key], item.recurrence, period) : null])) as LifecycleDates,
    timezone: item.timezone, currency: item.currency, resolution: null,
  };
}

function firstPeriod(input: ItemInput, today: string) {
  const anchor = deadlineDate(input.dates) ?? actionDate(input.dates);
  if (!anchor || !isAutomatic(input.recurrence)) return 0;
  const since = addDays(today, -31);
  if (input.recurrence.mode === 'days') return Math.max(0, Math.ceil(daysBetween(anchor, since) / input.recurrence.interval));
  const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const interval = input.recurrence.interval * (input.recurrence.mode === 'years' ? 12 : 1);
  const candidate = Math.max(0, Math.floor((monthIndex(since) - monthIndex(anchor)) / interval));
  return periodDate(anchor, input.recurrence, candidate) < since ? candidate + 1 : candidate;
}

function initialSchedule(input: ItemInput, generation: number, management: LifecycleItem['management'], now: Date): LifecycleItem {
  const period = firstPeriod(input, localDay(now, input.timezone));
  return { ...input, management, generation, firstPeriod: period, nextPeriod: period };
}

export function refreshLifecycle(book: LifecycleBook, now: Date) {
  let changed = false;
  const instant = now.toISOString();
  const reminders = new Set(book.reminders.map(reminder => reminder.id));
  const byItem = new Map<string, Occurrence[]>();
  for (const occurrence of book.occurrences) {
    const existing = byItem.get(occurrence.itemId);
    if (existing) existing.push(occurrence);
    else byItem.set(occurrence.itemId, [occurrence]);
  }
  for (const item of book.items) {
    if (item.management !== 'active') continue;
    const today = localDay(now, item.timezone);
    const startCatchup = addDays(today, -7);
    const occurrences = byItem.get(item.id) ?? [];
    const recurring = isAutomatic(item.recurrence);
    // Keep a visible next cycle and materialize any farther cycle whose own reminder is due.
    let reachedNext = false;
    while (book.occurrences.length < maxOccurrences && (recurring || item.nextPeriod === 0)) {
      const occurrence = occurrenceAt(item, item.nextPeriod);
      const effective = actionDate(occurrence.dates);
      const reminderDue = item.reminders.some(rule => {
        const anchor = occurrence.dates[rule.anchor];
        return anchor && addDays(anchor, -rule.days) <= today;
      });
      const previous = occurrences.at(-1);
      if (recurring && ((!effective || !isLifecycleDate(effective)) ||
          effective > today && (reachedNext || previous?.generation === item.generation && (actionDate(previous.dates) ?? '') > today) && !reminderDue)) break;
      book.occurrences.push(occurrence);
      occurrences.push(occurrence);
      item.nextPeriod++;
      reachedNext ||= Boolean(effective && effective > today);
      changed = true;
    }

    for (const occurrence of occurrences) {
      if (occurrence.generation !== item.generation || occurrence.resolution) continue;
      for (const rule of item.reminders) {
        const anchor = occurrence.dates[rule.anchor];
        if (!anchor) continue;
        const scheduledOn = addDays(anchor, -rule.days);
        if (scheduledOn < startCatchup || scheduledOn > today) continue;
        const id = `${occurrence.id}:${rule.anchor}:${scheduledOn}`;
        if (reminders.has(id) || book.reminders.length >= maxReminders) continue;
        book.reminders.push({ id, itemId: item.id, occurrenceId: occurrence.id, ...rule, scheduledOn, createdAt: instant, acknowledgedAt: null });
        reminders.add(id);
        changed = true;
      }
    }
  }
  return changed;
}

export function lifecycleStatus(occurrence: Occurrence, today: string) {
  const { dates, resolution } = occurrence;
  if (resolution) return 'completed';
  if (!actionDate(dates)) return 'undated';
  if (dates.expiry && today > dates.expiry) return 'expired';
  const deadline = deadlineDate(dates);
  if (deadline && today === deadline) return 'due';
  if (deadline && today > deadline) return 'overdue';
  if (dates.window && today >= dates.window) return 'actionable';
  const action = actionDate(dates);
  if (action && daysBetween(today, action) <= 30) return 'upcoming';
  return 'active';
}

export function lifecycleTimeline(item: LifecycleItem, occurrences: Occurrence[], today: string, horizon: number | null) {
  const finish = horizon === null ? null : addDays(today, horizon);
  const active = occurrences.filter(occurrence => !occurrence.resolution).slice();
  // "All" shows every finite item and a year of future cycles per repeating item.
  const last = finish ?? addDays(today, 365);
  if (isAutomatic(item.recurrence)) {
    for (let period = item.nextPeriod; period < item.nextPeriod + 367; period++) {
      const occurrence = occurrenceAt(item, period);
      const first = actionDate(occurrence.dates);
      if (!isLifecycleDate(first) || first > last) break;
      active.push(occurrence);
    }
  }
  const materialized = new Set(occurrences.map(occurrence => occurrence.id));
  return active.flatMap(occurrence => reminderAnchors.flatMap(kind => {
    const date = occurrence.dates[kind];
    return date && date >= today && (!finish || date <= finish) && (horizon !== null || materialized.has(occurrence.id) || date <= last)
      ? [{ item, occurrence, kind, date }]
      : [];
  }));
}

function closeReminders(book: LifecycleBook, now: Date, itemId: string, occurrenceId?: string) {
  for (const reminder of book.reminders) {
    if (reminder.itemId === itemId && (!occurrenceId || reminder.occurrenceId === occurrenceId)) reminder.acknowledgedAt ??= now.toISOString();
  }
}

export function applyLifecycle(book: LifecycleBook, command: unknown, now: Date) {
  const obj = record(command);
  const action = option(obj.action, ['save', 'import', 'manage', 'delete', 'acknowledge', 'resolve', 'reopen'] as const, '操作');
  const instant = now.toISOString();
  refreshLifecycle(book, now);

  if (action === 'save' || action === 'import') {
    const items = action === 'import' ? readLifecycleImport(obj.document).items.filter(input =>
      !book.items.some(item => item.id === input.id) && !book.imported.includes(input.id)) : [readLifecycleItem(obj.item)];
    if (!items.length) return;
    for (const input of items) {
      const index = book.items.findIndex(item => item.id === input.id);
      const current = book.items[index];
      if (!current) {
        if (book.items.length >= maxItems) invalid(`最多可保存 ${maxItems} 个事项。`);
        if (book.imported.includes(input.id)) invalid('这个事项编号已被使用。');
        book.items.push(initialSchedule(input, 0, 'active', now));
        if (action === 'import') book.imported.push(input.id);
        continue;
      }
      const rescheduled = JSON.stringify([current.dates, current.recurrence, current.timezone]) !== JSON.stringify([input.dates, input.recurrence, input.timezone]);
      if (rescheduled) {
        const today = localDay(now, current.timezone);
        book.occurrences = book.occurrences.filter(occurrence => {
          if (occurrence.itemId !== current.id || occurrence.generation !== current.generation || occurrence.resolution || occurrence.priorResolutions?.length) return true;
          const deadline = deadlineDate(occurrence.dates) ?? actionDate(occurrence.dates);
          return Boolean(isAutomatic(current.recurrence) && deadline && deadline < today);
        });
        closeReminders(book, now, current.id);
        const replacement = initialSchedule(input, current.generation + 1, current.management, now);
        if (isAutomatic(current.recurrence) && isAutomatic(input.recurrence)) {
          // A schedule edit must not recreate past periods already tracked by the old schedule.
          while (true) {
            const occurrence = occurrenceAt(replacement, replacement.firstPeriod);
            const deadline = deadlineDate(occurrence.dates) ?? actionDate(occurrence.dates);
            if (!deadline || deadline >= localDay(now, input.timezone)) break;
            replacement.firstPeriod++;
          }
          replacement.nextPeriod = replacement.firstPeriod;
        }
        book.items[index] = replacement;
      } else {
        book.items[index] = { ...current, ...input };
        for (const occurrence of book.occurrences) {
          if (occurrence.itemId === input.id && !occurrence.resolution) occurrence.currency = input.currency;
        }
        for (const reminder of book.reminders) {
          if (reminder.itemId === input.id && !input.reminders.some(rule => rule.anchor === reminder.anchor && rule.days === reminder.days)) {
            reminder.acknowledgedAt ??= instant;
          }
        }
      }
    }
  } else if (action === 'resolve' || action === 'reopen') {
    const occurrence = book.occurrences.find(occurrence => occurrence.id === obj.id);
    const item = book.items.find(item => item.id === occurrence?.itemId);
    if (!item || !occurrence || item.management !== 'active') invalid('这个周期已变更或不可处理。');
    if (action === 'reopen') {
      if (!occurrence.resolution || occurrence.resolution.outcome === 'renewed' && item.recurrence.mode === 'manual' && occurrence.generation !== item.generation) invalid('已生成下一轮的续期记录不能撤回。');
      (occurrence.priorResolutions ??= []).push({ ...occurrence.resolution, reopenedAt: instant });
      occurrence.resolution = null;
    } else {
      if (occurrence.resolution) invalid('这个周期已经处理。');
      const outcome = option(obj.outcome, outcomes, '处理结果');
      const nextExpiry = optionalDate(obj.nextExpiry, '新到期');
      const timestamp = obj.occurredAt === null ? instant : obj.occurredAt;
      const occurredDate = typeof timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(timestamp) ? new Date(timestamp) : null;
      if (!occurredDate || !Number.isFinite(occurredDate.getTime()) || occurredDate.toISOString() !== timestamp || occurredDate > now) invalid('请输入已经发生的处理时间。');
      occurrence.resolution = { outcome, amount: money(obj.amount), occurredAt: occurredDate.toISOString(), recordedAt: instant, notes: text(obj.notes, 1500, '处理备注') };
      closeReminders(book, now, item.id, occurrence.id);
      if (outcome === 'renewed' && item.recurrence.mode === 'manual') {
        if (!nextExpiry || nextExpiry <= (occurrence.dates.expiry ?? localDay(now, item.timezone)) || nextExpiry <= localDay(now, item.timezone)) invalid('请输入实际确认、且晚于当前周期的到期日期。');
        const windowDays = item.recurrence.windowDays;
        const dates = { ...blankDates(), start: occurrence.dates.expiry ?? localDay(occurredDate, item.timezone),
          window: windowDays === null ? null : addDays(nextExpiry, -windowDays), expiry: nextExpiry };
        const replacement = readLifecycleItem({ ...item, dates });
        book.items[book.items.indexOf(item)] = initialSchedule(replacement, item.generation + 1, 'active', now);
      } else if (nextExpiry) invalid('只有手动续期事项可登记新的实际到期日期。');
    }
  } else if (action === 'acknowledge') {
    const reminder = book.reminders.find(reminder => reminder.id === obj.id);
    if (!reminder) invalid('这条提醒已不存在。');
    reminder.acknowledgedAt ??= instant;
  } else {
    const id = identifier(obj.id);
    const item = book.items.find(item => item.id === id);
    if (!item) invalid('这个事项已不存在。');
    if (action === 'delete') {
      book.items = book.items.filter(item => item.id !== id);
      book.occurrences = book.occurrences.filter(occurrence => occurrence.itemId !== id);
      book.reminders = book.reminders.filter(reminder => reminder.itemId !== id);
    } else {
      item.management = option(obj.management, managementStates, '事项状态');
      if (item.management !== 'active') closeReminders(book, now, id);
    }
  }

  book.revision++;
  refreshLifecycle(book, now);
}
