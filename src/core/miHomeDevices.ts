import type { HassEntity } from 'home-assistant-js-websocket';
import { colors, uid, type Card, type Component, type Metric, type Workspace } from './model';
import { MI_HOME_COMPONENT, MI_HOME_PROVIDER, MI_HOME_REGIONS, type MiHomeRegion } from './miHomeIds';

export type DeviceBinding = { device: string; entity: string; remaining?: string };
type Property = { entity: string; name: string; category: 'power' | 'energy' | 'money' | 'remaining' | 'state' | 'other' };
export type MiHomeDevice = DeviceBinding & { name: string; model?: string; region?: Exclude<MiHomeRegion, 'all'>; properties?: Property[] };
export type CardChoices = ReadonlyMap<string, { metricId: string; title: string }[]>;
export type Electricity = { entity: string; rate: number };
export const MI_HOME_COST = 'energy-cost';
export const miHomeCardTitle = (device: string, metric: string) => (device === metric ? device : `${metric} · ${device}`).slice(0, 100);
type RegistryDevice = {
  id: string; name: string | null; name_by_user: string | null; model: string | null;
  identifiers?: [string, string][];
};
type RegistryEntity = {
  platform: string; entity_id: string; device_id: string | null;
  name?: string; original_name?: string; original_device_class?: string; translation_key?: string; disabled_by?: string | null; entity_category?: string | null;
};
const usable = (state: HassEntity): boolean => !['unknown', 'unavailable', ''].includes(state.state);
const labels: Record<string, string> = {
  on: '已开启', off: '已关闭', open: '已打开', closed: '已关闭',
  detected: '已检测到', clear: '未检测到', idle: '待机', standby: '待机',
  cooking: '烹饪中', heating: '加热中', running: '运行中', busy: '运行中',
  cook_reservation: '预约中',
  keep_warm: '保温中', warming: '保温中', completed: '已完成', finished: '已完成',
  cleaning: '清扫中', docked: '已回充', paused: '已暂停', unavailable: '设备离线', unknown: '状态未知',
};
const key = (text: string) => text.toLowerCase().trim().replace(/[\s-]+/g, '_');

function entityScore(entity: RegistryEntity) {
  const domain = entity.entity_id.split('.')[0];
  if (entity.disabled_by || entity.entity_category || !['sensor', 'binary_sensor', 'switch', 'light', 'fan', 'climate', 'vacuum', 'humidifier', 'air_purifier', 'cover', 'water_heater'].includes(domain)) return -1;
  if (/(?:^|[\s_.-])(status|operating_state|work_state)(?:$|[\s_-])|工作状态|烹饪状态/.test(entityText(entity))) return 3;
  return domain === 'sensor' ? 1 : 2;
}
function entityText(entity: RegistryEntity) {
  return [entity.entity_id, entity.translation_key, entity.original_name, entity.name].filter(Boolean).join(' ').toLowerCase();
}
const isRemaining = (entity: RegistryEntity) => /remaining[ _-]*(?:cooking[ _-]*)?(time|duration)|time[ _-]*(remaining|left)|left[ _-]*time|剩[余餘].*(?:时间|时长|時間|時長)/.test(entityText(entity));

function deviceRegion(device: RegistryDevice): MiHomeDevice['region'] {
  const tag = device.identifiers?.find(([domain]) => domain === 'xiaomi_home')?.[1];
  const code = tag?.match(/^([a-z0-9]+)_[^_]/)?.[1];
  return code && code !== 'all' && Object.hasOwn(MI_HOME_REGIONS, code) ? code as MiHomeDevice['region'] : undefined;
}

function energyFactor(unit: string) {
  if (unit === 'Wh') return .001;
  if (unit === 'kWh') return 1;
  if (unit === 'MWh') return 1000;
}

function discoverProperty(entity: RegistryEntity, state?: HassEntity): Property {
  const attribute = state?.attributes;
  const unit = String(attribute?.unit_of_measurement ?? '');
  const deviceClass = attribute?.device_class ?? entity.original_device_class;
  const category = isRemaining(entity) ? 'remaining' : deviceClass === 'power' || /^(mW|W|kW|MW)$/.test(unit) ? 'power'
    : deviceClass === 'energy' || energyFactor(unit) !== undefined ? 'energy'
    : deviceClass === 'monetary' ? 'money' : entityScore(entity) >= 2 ? 'state' : 'other';
  const standard = { remaining: '剩余时间', power: '实时功率', energy: '用电量', money: '电费', state: '当前状态', other: '' };
  return { entity: entity.entity_id, category, name: standard[category] || String(entity.name || entity.original_name || attribute?.friendly_name || entity.entity_id).trim().slice(0, 100) || entity.entity_id };
}

export function discoverMiHomeDevices(devices: RegistryDevice[], entities: RegistryEntity[], states = new Map<string, HassEntity>()): MiHomeDevice[] {
  const entries = new Map<string, RegistryEntity[]>();
  for (const entity of entities) {
    if (entity.platform !== 'xiaomi_home' || !entity.device_id || entity.entity_id.length > 200 || entityScore(entity) < 0) continue;
    const list = entries.get(entity.device_id) ?? [];
    list.push(entity);
    entries.set(entity.device_id, list);
  }
  return devices.flatMap(device => {
    const candidates = entries.get(device.id) ?? [];
    const primary = candidates.filter(entity => !isRemaining(entity)).sort((a, b) =>
      entityScore(b) - entityScore(a) || a.entity_id.localeCompare(b.entity_id))[0];
    const remaining = candidates.find(isRemaining);
    const entity = primary ?? remaining;
    const name = (device.name_by_user || device.name || device.model || entity?.original_name || '').trim().slice(0, 100) || '米家设备';
    const properties = candidates.map(item => discoverProperty(item, states.get(item.entity_id)));
    return entity ? [{ device: device.id, name, model: device.model ?? undefined, region: deviceRegion(device), entity: entity.entity_id, properties,
      ...(primary && remaining && { remaining: remaining.entity_id }) }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.device.localeCompare(b.device));
}

function secondsRemaining(entity: HassEntity): number | undefined {
  const unit = String(entity.attributes.unit_of_measurement ?? '').trim().toLowerCase();
  const factor = /^(s|sec|seconds?|秒)$/.test(unit) ? 1 : /^(min|m|minutes?|分钟)$/.test(unit) ? 60
    : /^(h|hours?|小时)$/.test(unit) ? 3600 : 0;
  if (factor && /^\d+(?:\.\d+)?$/.test(entity.state)) return Number(entity.state) * factor;
}

export function miHomeMetric(name: string, binding: DeviceBinding, states: Map<string, HassEntity>, now = Date.now()): Metric {
  const state = states.get(binding.entity);
  const base = { id: 'main', name, observed_at: new Date(now).toISOString(), stale_after: 90 };
  if (!state || !usable(state)) return { ...base, kind: 'state', value: state?.state === 'unknown' ? '状态未知' : '设备离线' };
  const remaining = binding.remaining ? states.get(binding.remaining) : undefined;
  const operating = /^(cooking|heating|running|busy|烹[饪飪調]中|煮[饭飯]中|加[热熱]中|运行中|運行中)$/.test(key(state.state));
  const seconds = remaining && usable(remaining) ? secondsRemaining(remaining) : undefined;
  if (operating && seconds && seconds <= 7 * 86400 && remaining) {
    const end = Date.parse(remaining.last_changed) + seconds * 1000;
    if (Number.isFinite(end) && end > now) return { ...base, kind: 'time_range', end: new Date(end).toISOString() };
  }
  const unit = state.attributes.unit_of_measurement;
  const number = Number(state.state);
  if (typeof unit === 'string' && unit && state.state.trim() && Number.isFinite(number)) {
    return { ...base, kind: 'gauge', value: number, unit };
  }
  return { ...base, kind: 'state', value: labels[key(state.state)] ?? state.state.slice(0, 80) };
}

export function miHomeDeviceMetrics(device: MiHomeDevice, states: Map<string, HassEntity>, electricity?: Electricity, now = Date.now()) {
  const metrics = [miHomeMetric(device.name, device, states, now)];
  const cooker = device.model?.includes('.cooker.');
  for (const property of device.properties ?? []) {
    const remaining = property.category === 'remaining' && property.entity === device.remaining;
    const metric = miHomeMetric(property.name, remaining ? device : { device: device.device, entity: property.entity }, states, now);
    const name = property.category === 'remaining' && cooker ? '剩余烹饪时间' : property.name;
    if (cooker && property.category === 'state' && metric.value === labels.running) metric.value = labels.cooking;
    metrics.push({ ...metric, id: property.entity, name });
  }
  const energy = electricity && (device.properties ?? []).find(property => property.entity === electricity.entity && property.category === 'energy');
  if (electricity && energy && Number.isFinite(electricity.rate) && electricity.rate >= 0) {
    const reading = metrics.find(metric => metric.id === energy.entity);
    const factor = reading && energyFactor(reading.unit ?? '');
    const value = reading?.kind === 'gauge' && factor && typeof reading.value === 'number' && reading.value >= 0
      ? reading.value * factor * electricity.rate : undefined;
    metrics.push({ id: MI_HOME_COST, name: '电费估算', observed_at: new Date(now).toISOString(), stale_after: 90,
      ...(value !== undefined && Number.isFinite(value) ? { kind: 'gauge', value, unit: '元' } : { kind: 'state', value: '等待用电量' }) });
  }
  return metrics;
}

export function miHomeEnergyOptions(device: MiHomeDevice, states: Map<string, HassEntity>) {
  return (device.properties ?? []).filter(property => property.category === 'energy'
    && energyFactor(String(states.get(property.entity)?.attributes.unit_of_measurement ?? '')) !== undefined);
}

export const miHomeComponent: Component = {
  manifest: {
    schema: 'progress/module/v1', id: MI_HOME_COMPONENT, name: '米家设备', version: '0.2.0',
    description: '通过 Home Assistant 查看米家设备状态。', author: 'Progress',
    runtime: { type: 'mi_home' }, permissions: ['network'], configuration: { schema: 'config.schema.json' }, renderer: 'number',
  },
  configSchema: { type: 'object', required: ['device'], additionalProperties: false, properties: {
    device: { type: 'string', maxLength: 120, minLength: 1 },
    costSource: { type: 'string', maxLength: 200 },
    rate: { type: 'number', minimum: 0 },
  } },
  category: 'services', icon: 'activity', builtin: true,
};

export function addMiHomeCards(workspace: Workspace, folder: string, connectionId: string, devices: MiHomeDevice[],
  choices?: CardChoices, electricity?: ReadonlyMap<string, Electricity>): Workspace {
  const instances = [...workspace.instances];
  const cards: Card[] = [];
  for (const device of devices) {
    const chosen = choices?.get(device.device) ?? (choices ? [] : [{ metricId: 'main', title: device.name }]);
    if (!chosen.length) continue;
    const index = instances.findIndex(instance => instance.componentId === MI_HOME_COMPONENT
      && instance.connectionIds?.includes(connectionId) && instance.config.device === device.device);
    let instance = instances[index] ?? { id: uid(), componentId: MI_HOME_COMPONENT, name: device.name,
      config: { device: device.device }, connectionIds: [connectionId], createdAt: new Date().toISOString() };
    const rate = electricity?.get(device.device);
    if (rate && chosen.some(choice => choice.metricId === MI_HOME_COST)) {
      instance = { ...instance, config: { ...instance.config, costSource: rate.entity, rate: rate.rate } };
    }
    if (index < 0) instances.push(instance);
    else instances[index] = instance;
    for (const { metricId, title } of chosen) {
      if ([...workspace.cards, ...cards].some(card => card.instanceId === instance.id && card.metricId === metricId)) continue;
      cards.push({ id: uid(), instanceId: instance.id, metricId, title, renderer: 'number',
        ...(metricId === device.remaining && { icon: 'timer' }), color: colors[(workspace.cards.length + cards.length) % colors.length], folderId: folder });
    }
  }
  if (!cards.length) return workspace;
  return {
    ...workspace,
    components: [...workspace.components.filter(component => component.manifest.id !== MI_HOME_COMPONENT), miHomeComponent],
    connections: workspace.connections?.some(connection => connection.id === connectionId)
      ? workspace.connections : [...workspace.connections ?? [], { id: connectionId, providerId: MI_HOME_PROVIDER,
        method: 'oauth', kind: 'direct', label: '米家 · Home Assistant', priority: 0 }],
    instances,
    cards: [...workspace.cards, ...cards],
  };
}
