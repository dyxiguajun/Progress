import { normalizeMetrics } from './metrics';
import { colors, compatibleRenderers, proportion, uid, type Component, type Metric, type Workspace } from './model';
import type { CardChoices } from './miHomeDevices';

const format = 'progress/mi-home/v1';
export type DeviceSnapshot = { id: string; name: string; model?: string; metrics: Metric[] };

export function miHomeSnapshotFile(devices: Omit<DeviceSnapshot, 'id'>[]) {
  return JSON.stringify({ schema: format, capturedAt: new Date().toISOString(), devices: devices.map(({ name, model, metrics }) => ({
    name, ...(model && { model }), metrics: normalizeMetrics(metrics.map((metric, index) => ({ ...metric, id: `metric-${index + 1}` }))),
  })) }, null, 2);
}

export function readMiHomeSnapshot(text: string, fileName: string): DeviceSnapshot[] {
  const value: unknown = JSON.parse(text);
  const grouped = value && typeof value === 'object' && 'schema' in value && value.schema === format;
  const devices: unknown = grouped && 'devices' in value ? value.devices
    : [{ name: fileName.replace(/\.[^.]+$/, ''), metrics: normalizeMetrics(value) }];
  if (!Array.isArray(devices) || !devices.length || devices.length > 50) throw new Error('请选择包含 1–50 台设备的数据文件。');
  return devices.map((device, index) => {
    if (typeof device?.name !== 'string' || !device.name.trim() || !Array.isArray(device.metrics)) throw new Error('设备数据需要名称和指标。');
    const metrics = normalizeMetrics(device.metrics);
    return {
      id: String(index), name: device.name.trim().slice(0, 100),
      ...(typeof device.model === 'string' && { model: device.model.slice(0, 100) }),
      metrics: metrics.map(({ stale_after: _stale, ...metric }) => {
        if (metric.kind !== 'time_range') return metric;
        if (!metric.observed_at) throw new Error('剩余时间快照需要观测时间。');
        const observed = Date.parse(metric.observed_at);
        if (metric.start) return { id: metric.id, name: metric.name, kind: 'range' as const, value: 100 * proportion(metric, observed)!,
          min: 0, max: 100, unit: '%', observed_at: metric.observed_at };
        return {
          id: metric.id, name: metric.name, kind: 'gauge' as const,
          value: Math.max(0, Math.ceil((Date.parse(metric.end!) - observed) / 1000)),
          unit: '秒', observed_at: metric.observed_at,
        };
      }),
    };
  });
}

export function addMiHomeSnapshots(workspace: Workspace, folderId: string, devices: DeviceSnapshot[], choices: CardChoices): Workspace {
  const next = { ...workspace, components: [...workspace.components], instances: [...workspace.instances], cards: [...workspace.cards] };
  for (const source of devices) {
    const selected = choices.get(source.id) ?? [];
    if (!selected.length) continue;
    const component: Component = {
      manifest: {
        schema: 'progress/module/v1', id: `dev.progress.device-snapshot.${uid()}`, name: source.name,
        version: '0.1.0', description: '导入的设备状态快照', author: 'Progress',
        runtime: { type: 'static', entry: 'data.json' }, configuration: { schema: 'config.schema.json' },
      },
      configSchema: { type: 'object', properties: {}, additionalProperties: false },
      metrics: source.metrics.filter(metric => selected.some(choice => choice.metricId === metric.id)), category: 'services', icon: 'activity',
    };
    next.components.push(component);
    const instanceId = uid();
    next.instances.push({ id: instanceId, componentId: component.manifest.id, name: source.name, config: {}, createdAt: new Date().toISOString() });
    for (const choice of selected) {
      const metric = component.metrics?.find(item => item.id === choice.metricId);
      if (metric) next.cards.push({ id: uid(), title: choice.title, instanceId, folderId, metricId: metric.id,
        renderer: compatibleRenderers(metric)[0], color: colors[next.cards.length % colors.length] });
    }
  }
  return next;
}
