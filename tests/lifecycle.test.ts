import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, applyLifecycle, lifecycleStatus, lifecycleTimeline, localDay, newLifecycleBook, newLifecycleItem,
  readLifecycleImport, readLifecycleItem, refreshLifecycle, type ItemInput, type Occurrence,
} from '../src/core/lifecycle';

const now = (date: string) => new Date(date + 'T12:00:00Z');
function item(overrides: Partial<ItemInput> = {}) {
  const initial = newLifecycleItem('example');
  return { ...initial, name: 'Example', ...overrides };
}
function save(input: ItemInput, at: string) {
  const book = newLifecycleBook();
  applyLifecycle(book, { action: 'save', item: input }, now(at));
  return book;
}
function resolution(id: string, outcome = 'paid', nextExpiry: string | null = null) {
  return { action: 'resolve', id, outcome, amount: 19.25, occurredAt: null, notes: 'Receipt recorded.', nextExpiry };
}
const byDate = (occurrences: Occurrence[]) => occurrences.map(cycle => cycle.dates.due);

describe('lifecycle calendar', () => {
  it('uses the item calendar across local midnight, daylight changes and leap days', () => {
    expect(localDay(new Date('2026-11-30T07:59:59Z'))).toBe('2026-11-29');
    expect(localDay(new Date('2026-11-30T08:00:00Z'))).toBe('2026-11-30');
    expect(localDay(new Date('2027-03-15T06:59:59Z'))).toBe('2027-03-14');
    expect(localDay(new Date('2027-03-15T07:00:00Z'))).toBe('2027-03-15');
    expect(localDay(new Date('2026-12-31T16:30:00Z'), 'Asia/Shanghai')).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-12-31', 1)).toBe('2029-01-01');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2028-01-31', 2)).toBe('2028-03-31');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
  });

  it('treats a 30-day plan and a calendar month differently and keeps independent periods', () => {
    const build = (mode: 'months' | 'days', interval: number) => {
      const input = item();
      input.dates.due = '2028-01-31';
      input.recurrence = { mode, interval, windowDays: null };
      const book = save(input, '2028-01-31');
      refreshLifecycle(book, now('2028-03-31'));
      return book;
    };
    const monthly = build('months', 1), days = build('days', 30);
    expect(byDate(monthly.occurrences)).toEqual(['2028-01-31','2028-02-29','2028-03-31','2028-04-30']);
    expect(byDate(days.occurrences)).toEqual(['2028-01-31','2028-03-01','2028-03-31','2028-04-30']);
    expect(lifecycleStatus(monthly.occurrences[0], '2028-03-31')).toBe('overdue');
    applyLifecycle(monthly, resolution(monthly.occurrences[1].id), now('2028-03-31'));
    expect(monthly.occurrences[0].resolution).toBeNull();
    expect(monthly.occurrences[1].resolution?.amount).toBe(19.25);
    expect(monthly.occurrences[2].resolution).toBeNull();
    applyLifecycle(monthly, { action: 'reopen', id: monthly.occurrences[1].id }, now('2028-04-01'));
    expect(monthly.occurrences[1].resolution).toBeNull();
    expect(monthly.occurrences[1].priorResolutions?.[0].amount).toBe(19.25);
  });

  it('separates opening, due, grace and expiry without inferring completion', () => {
    const input = item();
    input.dates = { start: '2027-01-01', window: '2027-04-01', due: '2027-07-01', grace: '2027-07-04', expiry: '2027-07-07' };
    const book = save(input, '2027-01-01');
    const cycle = book.occurrences[0];
    expect(lifecycleStatus(cycle, '2027-03-01')).toBe('active');
    expect(lifecycleStatus(cycle, '2027-03-31')).toBe('upcoming');
    expect(lifecycleStatus(cycle, '2027-04-01')).toBe('actionable');
    expect(lifecycleStatus(cycle, '2027-07-01')).toBe('due');
    expect(lifecycleStatus(cycle, '2027-07-02')).toBe('overdue');
    expect(lifecycleStatus(cycle, '2027-07-08')).toBe('expired');
    expect(cycle.resolution).toBeNull();
    expect(lifecycleTimeline(book.items[0], book.occurrences, '2027-06-18', 30).map(event => event.kind)).toEqual(['due', 'grace', 'expiry']);
  });

  it('keeps unknown dates and rejects impossible dates and unsafe links', () => {
    const input = item();
    expect(save(input, '2028-01-01').occurrences[0].dates.expiry).toBeNull();
    expect(() => readLifecycleItem({ ...input, dates: { ...input.dates, expiry: '2027-02-29' } })).toThrow();
    expect(() => readLifecycleItem({ ...input, timezone: 'not/a/timezone' })).toThrow();
    expect(() => readLifecycleItem({ ...input, url: 'javascript:alert(1)' })).toThrow();
    expect(() => readLifecycleItem({ ...input, url: 'https://name:password@example.com' })).toThrow();
  });
});

describe('lifecycle history and reminders', () => {
  it('creates a manual renewal only from the confirmed expiry, preserving the old cycle', () => {
    const input = item({ type: 'renewal', recurrence: { mode: 'manual', interval: 1, windowDays: 120 } });
    input.dates = { ...input.dates, expiry: '2027-09-12', window: '2027-05-15' };
    const book = save(input, '2027-07-31');
    const first = book.occurrences[0];
    expect(() => applyLifecycle(structuredClone(book), resolution(first.id, 'renewed'), now('2027-07-31'))).toThrow();
    applyLifecycle(book, resolution(first.id, 'renewed', '2028-11-03'), now('2027-07-31'));
    expect(book.occurrences[0].dates.expiry).toBe('2027-09-12');
    expect(book.occurrences[0].resolution?.outcome).toBe('renewed');
    expect(book.occurrences[1].dates.expiry).toBe('2028-11-03');
    expect(book.occurrences[1].dates.window).toBe(addDays('2028-11-03',-120));
    expect(book.occurrences[1].resolution).toBeNull();
  });

  it('deduplicates rule occurrences and preserves acknowledged records on repeat scans', () => {
    const input = item();
    input.dates.window = '2027-07-01';
    input.dates.expiry = '2027-11-28';
    input.reminders = [{ anchor: 'window', days: 0 }, { anchor: 'window', days: 0 }, { anchor: 'expiry', days: 1 }];
    const book = save(input, '2027-06-30');
    expect(book.reminders).toEqual([]);
    refreshLifecycle(book, new Date('2027-07-01T07:00:00Z'));
    refreshLifecycle(book, now('2027-07-02'));
    expect(book.reminders).toHaveLength(1);
    expect(book.reminders[0].scheduledOn).toBe('2027-07-01');
    applyLifecycle(book, { action: 'acknowledge', id: book.reminders[0].id }, now('2027-07-02'));
    expect(refreshLifecycle(book, now('2027-07-03'))).toBe(false);
    expect(book.reminders[0].acknowledgedAt).toBe(now('2027-07-02').toISOString());
  });

  it('materializes a future period when its earliest reminder is already due', () => {
    const input = item({ recurrence: { mode: 'months', interval: 1, windowDays: null }, reminders: [{ anchor: 'due', days: 75 }] });
    input.dates.due = '2027-02-01';
    const book = save(input, '2027-02-25');
    expect(byDate(book.occurrences)).toEqual(['2027-02-01','2027-03-01','2027-04-01','2027-05-01']);
    expect(book.reminders.map(reminder => reminder.scheduledOn)).toEqual([]);
    refreshLifecycle(book, now('2027-03-18'));
    expect(book.reminders.map(reminder => reminder.scheduledOn)).toEqual(['2027-03-18']);
    expect(byDate(book.occurrences).at(-1)).toBe('2027-06-01');
  });

  it('does not reopen archived items or duplicate imports, including after deletion', () => {
    const at = now('2027-01-31'), input = item(), book = newLifecycleBook();
    input.dates.due = '2027-02-01';
    input.reminders = [{ anchor: 'due', days: 0 }];
    const document = readLifecycleImport({ format: 'progress/lifecycle-items/v1', items: [input] });
    const command = { action: 'import', document };
    applyLifecycle(book, command, at);
    applyLifecycle(book, command, at);
    expect(book.items).toHaveLength(1);
    expect(book.revision).toBe(1);
    applyLifecycle(book, { action: 'manage', id: input.id, management: 'archived' }, at);
    refreshLifecycle(book, now('2027-02-01'));
    expect(book.reminders).toHaveLength(0);
    applyLifecycle(book, { action: 'manage', id: input.id, management: 'active' }, now('2027-02-01'));
    expect(book.reminders).toHaveLength(1);
    applyLifecycle(book, { action: 'delete', id: input.id }, at);
    applyLifecycle(book, command, at);
    expect(book.items).toHaveLength(0);
    expect(book.reminders).toHaveLength(0);
  });
});
