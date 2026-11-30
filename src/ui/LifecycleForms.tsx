import { useState, type FormEvent, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import {
  dateFields, isAutomatic, itemTypes, outcomes, priorities, readLifecycleItem, recurrenceModes,
  reminderAnchors, renewalModes, verificationStates, type ItemInput, type LifecycleCommand,
  type LifecycleItem, type Occurrence, type ReminderRule,
} from '../core/lifecycle';
import { Modal } from './shared';
import { LifecycleError } from '../core/lifecycle';

export const dateLabels = { start: '生效日期', window: '窗口开启', due: '处理日期', grace: '宽限期结束', expiry: '失效日期' };
export const typeLabels = ['一次性事项', '付款', '续期', '固定有效期', '试用', '保障', '资格认证', '待补全'];
export const outcomeLabels = ['已处理', '已付款', '已续期', '搬家', '不续期', '已结束'];
export const verificationLabels = ['已验证', '历史记录', '部分验证', '待验证'];
export const priorityLabels = ['紧急', '高', '中', '低'];
export const recurrenceLabels = ['一次性', '按天', '按自然月', '按年', '手动续期后更新'];
export const renewalLabels = ['手动', '自动', '无续期'];
export const titleForOutcome = (outcome: typeof outcomes[number]) => outcomeLabels[outcomes.indexOf(outcome)];
export const errorText = (error: unknown, fallback: string) => error instanceof LifecycleError || error instanceof Error && error.constructor === Error ? error.message : fallback;
export const displayMoney = (amount: number, currency: string) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency, currencyDisplay: 'code' }).format(amount);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field lifecycle-field"><span>{label}</span>{children}</label>;
}

function Selection<T extends string>({ options, labels, value, change, empty }: {
  options: readonly T[]; labels: readonly string[]; value: T | ''; change: (value: T) => void; empty?: string;
}) {
  return <select value={value} onChange={event => change(event.target.value as T)}>
    {empty && <option value="">{empty}</option>}
    {options.map((option, i) => <option key={option} value={option}>{labels[i]}</option>)}
  </select>;
}

type FormProps = { close: () => void; submit: (command: LifecycleCommand) => Promise<void> };
const dateInput = { min: '1900-01-01', max: '9999-12-31' };

export function LifecycleEdit({ initial, close, submit, existing }: FormProps & { initial: ItemInput; existing: boolean }) {
  const [item, set] = useState(initial), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const change = <K extends keyof ItemInput>(key: K, value: ItemInput[K]) => set(old => ({ ...old, [key]: value }));
  const ruleChange = (index: number, rule: ReminderRule) => change('reminders', item.reminders.map((old, i) => i === index ? rule : old));

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try { await submit({ action: 'save', item: readLifecycleItem(item) }); close(); }
    catch (cause) { setError(errorText(cause, '无法保存事项，请重试。')); }
    finally { setBusy(false); }
  }

  return <Modal title={existing ? '编辑事项' : '新建事项'} onClose={() => { if (!busy) close(); }} dirtyKey={JSON.stringify(item)} wide>
    <form onSubmit={save} className="lifecycle-form">
      <div className="modal-body">
        <fieldset disabled={busy}>
          <legend>事项</legend>
          <div className="lifecycle-fields">
            <Field label="名称"><input data-autofocus="" required maxLength={160} value={item.name} onChange={e => change('name', e.target.value)}/></Field>
            <Field label="类型"><Selection options={itemTypes} labels={typeLabels} value={item.type} change={value => change('type', value)}/></Field>
            <Field label="分类"><input maxLength={80} value={item.category} onChange={e => change('category', e.target.value)}/></Field>
            <Field label="服务商"><input maxLength={120} value={item.provider} onChange={e => change('provider', e.target.value)}/></Field>
            <Field label="优先级"><Selection options={priorities} labels={priorityLabels} value={item.priority} change={value => change('priority', value)}/></Field>
            <Field label="管理链接"><input type="url" maxLength={2000} value={item.url ?? ''} onChange={e => change('url', e.target.value || null)}/></Field>
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>时间与周期</legend>
          <div className="lifecycle-fields">
            {dateFields.map(key => <Field key={key} label={dateLabels[key]}>
              <input type="date" {...dateInput} value={item.dates[key] ?? ''} onChange={e => change('dates', { ...item.dates, [key]: e.target.value || null })}/>
            </Field>)}
            <Field label="时区"><input maxLength={80} required list="lifecycle-zones" value={item.timezone} onChange={e => change('timezone', e.target.value)}/>
              <datalist id="lifecycle-zones"><option value="America/Los_Angeles"/><option value="America/New_York"/><option value="Asia/Shanghai"/><option value="UTC"/></datalist>
            </Field>
            <Field label="重复规则"><Selection options={recurrenceModes} labels={recurrenceLabels} value={item.recurrence.mode}
              change={mode => change('recurrence', { mode, interval: 1, windowDays: null })}/></Field>
            {isAutomatic(item.recurrence) && <Field label="周期间隔"><input type="number" min={1} max={365} required value={item.recurrence.interval || ''} onChange={e => change('recurrence', { ...item.recurrence, interval: Number(e.target.value) })}/></Field>}
            {item.recurrence.mode === 'manual' && <Field label="下周期窗口提前天数"><input type="number" min={0} max={730} value={item.recurrence.windowDays ?? ''} onChange={e => change('recurrence', { ...item.recurrence, windowDays: e.target.value === '' ? null : Number(e.target.value) })}/></Field>}
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>费用与验证</legend>
          <div className="lifecycle-fields">
            <Field label="参考金额"><input type="number" min={0} step="any" value={item.amount ?? ''} onChange={e => change('amount', e.target.value === '' ? null : Number(e.target.value))}/></Field>
            <Field label="币种"><input required maxLength={3} value={item.currency} onChange={e => change('currency', e.target.value)}/></Field>
            <Field label="续期方式"><Selection options={renewalModes} labels={renewalLabels} empty="待确认" value={item.renewalMode ?? ''}
              change={value => change('renewalMode', value || null)}/></Field>
            <Field label="自动续费"><select value={String(item.autoRenew)} onChange={e => change('autoRenew', e.target.value === 'null' ? null : e.target.value === 'true')}>
              <option value="null">待确认</option><option value="true">开启</option><option value="false">关闭</option>
            </select></Field>
            <Field label="验证状态"><Selection options={verificationStates} labels={verificationLabels} value={item.verification} change={value => change('verification', value)}/></Field>
            <Field label="最后验证日期"><input type="date" {...dateInput} value={item.verifiedOn ?? ''} onChange={e => change('verifiedOn', e.target.value || null)}/></Field>
          </div>
          <Field label="数据来源"><input maxLength={500} value={item.source} onChange={e => change('source', e.target.value)}/></Field>
          <Field label="待确认信息"><input maxLength={500} value={item.missing} onChange={e => change('missing', e.target.value)}/></Field>
          <Field label="备注"><textarea rows={3} maxLength={4000} value={item.notes} onChange={e => change('notes', e.target.value)}/></Field>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>提醒规则</legend>
          {item.reminders.map((rule, index) => <div className="lifecycle-rule" key={index}>
            <Field label="日期基准"><Selection options={reminderAnchors} labels={reminderAnchors.map(key => dateLabels[key])} value={rule.anchor} change={anchor => ruleChange(index, { ...rule, anchor })}/></Field>
            <Field label="提前天数"><input type="number" min={0} max={730} required value={rule.days} onChange={e => ruleChange(index, { ...rule, days: Number(e.target.value) })}/></Field>
            <button type="button" className="icon-button" aria-label={`移除提醒规则 ${index + 1}`} onClick={() => change('reminders', item.reminders.filter((_, i) => i !== index))}><X size={18}/></button>
          </div>)}
          <button type="button" className="button secondary" disabled={item.reminders.length >= 24} onClick={() => {
            const anchor = item.dates.window ? 'window' : item.dates.expiry && !item.dates.due ? 'expiry' : 'due';
            change('reminders', [...item.reminders, { anchor, days: 0 }]);
          }}><Plus size={16}/>添加提醒规则</button>
        </fieldset>
        {error && <p className="notice error-notice" role="alert">{error}</p>}
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={busy}>取消</button><button className="button primary" disabled={busy}>{busy ? '保存中…' : '保存事项'}</button></div>
    </form>
  </Modal>;
}

export function LifecycleResolve({ item, occurrence, close, submit }: FormProps & { item: LifecycleItem; occurrence: Occurrence }) {
  const [outcome, setOutcome] = useState<typeof outcomes[number]>(item.type === 'payment' ? 'paid' : item.recurrence.mode === 'manual' ? 'renewed' : 'completed');
  const [amount, setAmount] = useState(''), [time, setTime] = useState(''), [useNow, setUseNow] = useState(true);
  const [nextExpiry, setExpiry] = useState(''), [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const renew = outcome === 'renewed' && item.recurrence.mode === 'manual';

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const date = useNow ? null : new Date(time);
      if (date && (!Number.isFinite(date.getTime()) ||
          new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) !== time)) {
        throw new Error('请输入有效的本地处理时间。');
      }
      await submit({ action: 'resolve', id: occurrence.id, outcome, amount: amount === '' ? null : Number(amount),
        occurredAt: date?.toISOString() ?? null, notes, nextExpiry: renew ? nextExpiry : null });
      close();
    } catch (cause) { setError(errorText(cause, '无法保存处理结果，请重试。')); }
    finally { setBusy(false); }
  }

  return <Modal title={`登记处理 · ${item.name}`} onClose={() => { if (!busy) close(); }} dirtyKey={JSON.stringify([outcome, amount, time, useNow, nextExpiry, notes])}>
    <form onSubmit={save} className="lifecycle-form">
      <div className="modal-body">
        <fieldset disabled={busy}>
          <Field label="处理结果"><Selection options={outcomes} labels={outcomeLabels} value={outcome} change={setOutcome}/></Field>
          <Field label={`实际金额（${occurrence.currency}）`}><input type="number" min={0} step="any" value={amount} onChange={e => setAmount(e.target.value)}/></Field>
          <label className="choice"><input type="checkbox" checked={useNow} onChange={e => setUseNow(e.target.checked)}/>以当前时间登记</label>
          {!useNow && <Field label={`实际处理时间（${Intl.DateTimeFormat().resolvedOptions().timeZone}）`}><input required type="datetime-local" value={time} onChange={e => setTime(e.target.value)}/></Field>}
          {renew && <Field label="实际确认的新到期日"><input {...dateInput} required type="date" value={nextExpiry} onChange={e => setExpiry(e.target.value)}/></Field>}
          <Field label="处理备注"><textarea rows={2} maxLength={1500} value={notes} onChange={e => setNotes(e.target.value)}/></Field>
        </fieldset>
        {error && <p role="alert" className="notice error-notice">{error}</p>}
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={busy}>取消</button><button className="button primary" disabled={busy}>{busy ? '保存中…' : '确认处理结果'}</button></div>
    </form>
  </Modal>;
}
