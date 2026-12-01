import { formatCountdown } from '../core/presentation';
import { miHomeCardTitle, type CardChoices } from '../core/miHomeDevices';
import type { DeviceSnapshot } from '../core/miHomeSnapshot';
import type { Metric } from '../core/model';
import type { ReactNode } from 'react';

type PickerDevice = DeviceSnapshot & { recommended?: string[]; added?: string[] };
type Choice = { metricId: string; title: string };
const sampleFor = (metric: Metric) => {
  if (metric.kind === 'time_range' && metric.end) {
    const clock = formatCountdown(metric.end, metric.observed_at ? Date.parse(metric.observed_at) : Date.now());
    return `${clock.value} ${clock.unit}`.trim();
  }
  return [metric.value, metric.unit].filter(value => value !== undefined).join(' ');
};

export function MiHomeCardPicker({ devices, selections, disabled, onSelect, onDownload, options }: {
  devices: PickerDevice[]; selections: CardChoices; disabled: boolean;
  onSelect: (id: string, choices: Choice[]) => void; onDownload: (device: PickerDevice) => void;
  options?: (device: PickerDevice) => ReactNode;
}) {
  return <div className="hosted-account-form">{devices.map(device => {
    const selected = selections.get(device.id) ?? [];
    const recommended = device.recommended ?? device.metrics.map(metric => metric.id);
    const nextRecommended = device.metrics.filter(metric => recommended.includes(metric.id) && !device.added?.includes(metric.id) && !selected.some(choice => choice.metricId === metric.id));
    return <details key={device.id} className="advanced-details">
      <summary>{device.name}{device.model ? ` · ${device.model}` : ''}{selected.length ? ` · 已选 ${selected.length} 张` : ''}</summary>
      {options?.(device)}
      <div className="hosted-account-actions">
        <button type="button" className="button secondary" disabled={disabled || !nextRecommended.length} onClick={() => onSelect(device.id,
          [...selected, ...nextRecommended.map(metric => ({ metricId: metric.id, title: miHomeCardTitle(device.name, metric.name) }))])}>选择推荐卡片</button>
        <button type="button" className="button secondary" onClick={() => onDownload(device)}>下载设备数据</button>
      </div>
      {device.metrics.map(metric => {
        const choice = selected.find(item => item.metricId === metric.id);
        const added = device.added?.includes(metric.id);
        return <div key={metric.id}>
          <label className="choice">
            <input type="checkbox" checked={!!choice || !!added} disabled={disabled || added} onChange={event => {
              onSelect(device.id, event.target.checked ? [...selected, { metricId: metric.id, title: miHomeCardTitle(device.name, metric.name) }]
                : selected.filter(item => item.metricId !== metric.id));
            }}/>
            <span>{metric.name}<small>{[sampleFor(metric), added ? '已添加' : ''].filter(Boolean).join(' · ')}</small></span>
          </label>
          {choice && <label className="field"><span>卡片名称</span><input aria-label={`${metric.name}卡片名称`} maxLength={100} value={choice.title}
            onChange={event => onSelect(device.id, selected.map(item => item.metricId === metric.id ? { ...item, title: event.target.value } : item))}/></label>}
        </div>;
      })}
    </details>;
  })}</div>;
}
