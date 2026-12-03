import { expect, test } from 'vitest';
import { Auth, type HassEntityState } from 'home-assistant-js-websocket';
import 'fake-indexeddb/auto';
import { emptyWorkspace } from '../src/core/components';
import { authorizeMiHomeDevices, loadMiHomeConnection } from '../src/core/miHome';
import { addMiHomeCards, discoverMiHomeDevices, miHomeDeviceMetrics, miHomeMetric, MI_HOME_COST } from '../src/core/miHomeDevices';
import { addMiHomeSnapshots, miHomeSnapshotFile, readMiHomeSnapshot } from '../src/core/miHomeSnapshot';
import { portableWorkspace } from '../src/core/packages';
import { assertWorkspace } from '../src/core/validation';

test('imports only Xiaomi Home devices and creates one portable card per device', () => {
  const devices = [
    { id: 'cooker', name: '小饭煲', name_by_user: '厨房饭煲', model: null, identifiers: [['xiaomi_home', 'cn_123']] as [string, string][] },
    { id: 'other', name: '其他设备', name_by_user: null, model: null },
  ];
  const entities = [
    { platform: 'xiaomi_home', entity_id: 'sensor.rice_cooker_status', device_id: 'cooker', original_name: '状态' },
    { platform: 'xiaomi_home', entity_id: 'sensor.rice_cooker_left_time', device_id: 'cooker' },
    { platform: 'xiaomi_home', entity_id: 'sensor.rice_cooker_temperature', device_id: 'cooker' },
    { platform: 'other', entity_id: 'sensor.other_status', device_id: 'other' },
  ];
  const discovered = discoverMiHomeDevices(devices, entities);
  expect(discovered).toMatchObject([{ device: 'cooker', name: '厨房饭煲', entity: 'sensor.rice_cooker_status', remaining: 'sensor.rice_cooker_left_time', region: 'cn' }]);
  const workspace = emptyWorkspace();
  const folder = workspace.folders![0].id;
  const result = addMiHomeCards(workspace, folder, 'connection', discovered);
  assertWorkspace(result);
  expect(addMiHomeCards(result, folder, 'connection', discovered)).toBe(result);
  const copy = portableWorkspace(result);
  assertWorkspace(copy);
  expect(copy.cards).toHaveLength(1);
  expect(copy.instances[0].config).toEqual({ device: 'cooker' });
  expect(copy.connections?.[0]).toMatchObject({ id: 'connection', method: 'oauth', reconnect: true });
});

test('builds countdowns from a known live cooking status, unit and entity timestamp', () => {
  const at = '2026-11-29T18:00:00.000Z', now = Date.parse(at) + 30_000;
  const binding = { device: 'cooker', entity: 'sensor.rice_status', remaining: 'sensor.left_time' };
  const reading = (entity_id: string, state: string, unit?: string): HassEntityState => ({
    entity_id, state, last_changed: at, last_updated: at, attributes: { unit_of_measurement: unit },
    context: { id: 'fixture', parent_id: null, user_id: null },
  });
  const states = new Map([
    [binding.entity, reading(binding.entity, 'cooking')],
    [binding.remaining, reading(binding.remaining, '7', 'min')],
  ]);
  expect(miHomeMetric('饭煲', binding, states, now)).toMatchObject({ kind: 'time_range', end: '2026-11-29T18:07:00.000Z' });
  expect(miHomeMetric('饭煲', binding, states, now + 600_000)).toMatchObject({ kind: 'state', value: '烹饪中' });
  states.set(binding.entity, reading(binding.entity, 'keep-warm'));
  expect(miHomeMetric('饭煲', binding, states, now)).toMatchObject({ kind: 'state', value: '保温中' });
  states.set(binding.entity, reading(binding.entity, 'unavailable'));
  expect(miHomeMetric('饭煲', binding, states, now)).toMatchObject({ kind: 'state', value: '设备离线' });
});

test('shows first-generation cooker status and temperature without inventing a countdown', () => {
  const at = '2026-11-29T18:00:00.000Z';
  const states = new Map<string, HassEntityState>([
    ['sensor.legacy_status', { entity_id: 'sensor.legacy_status', state: 'Running', attributes: { device_class: 'enum' },
      last_changed: at, last_updated: at, context: { id: 'fixture', parent_id: null, user_id: null } }],
    ['sensor.legacy_temperature', { entity_id: 'sensor.legacy_temperature', state: '73', attributes: { unit_of_measurement: '°C' },
      last_changed: at, last_updated: at, context: { id: 'fixture', parent_id: null, user_id: null } }],
  ]);
  const [cooker] = discoverMiHomeDevices([{ id: 'eh1', name: '米家小饭煲', name_by_user: null, model: 'chunmi.cooker.eh1' }], [
    { entity_id: 'sensor.legacy_status', device_id: 'eh1', platform: 'xiaomi_home', original_name: '工作状态' },
    { entity_id: 'sensor.legacy_temperature', device_id: 'eh1', platform: 'xiaomi_home', original_name: '温度' },
  ], states);
  const metrics = miHomeDeviceMetrics(cooker, states, undefined, Date.parse(at)).slice(1);
  expect(metrics).toMatchObject([{ name: '当前状态', kind: 'state', value: '烹饪中' }, { name: '温度', kind: 'gauge', value: 73, unit: '°C' }]);
});

test('vault authorizes only the current Progress account and selected device', async () => {
  const { readCredential, vaultGet } = await import('../src/core/vault');
  const auth = new Auth({
    hassUrl: 'https://hass.example.test', clientId: 'https://progress.example.test/',
    access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires: Date.now() + 3600000, expires_in: 3600,
  });
  const cooker = { device: 'cooker', entity: 'sensor.cooker', name: '饭煲' };
  const fan = { device: 'fan', entity: 'fan.fixture', name: '风扇' };
  await authorizeMiHomeDevices('first-user', 'connection', { auth, devices: [cooker, fan], states: new Map() }, [cooker], 'de');
  const key = 'mi-home:first-user:connection';
  expect(JSON.stringify(await vaultGet(key))).not.toContain('fixture-refresh');
  expect(JSON.parse(await readCredential(key)).devices).toEqual([cooker]);
  expect(JSON.parse(await readCredential(key)).region).toBe('de');
  await expect(loadMiHomeConnection('second-user', 'connection')).rejects.toMatchObject({ code: 'permission' });
});

test('power and energy stay distinct and fee requires a device energy reading and explicit rate', () => {
  const now = Date.parse('2026-11-29T18:00:00.000Z');
  const state = (entity_id: string, value: string, unit?: string): HassEntityState => ({
    entity_id, state: value, last_changed: new Date(now).toISOString(), last_updated: new Date(now).toISOString(),
    attributes: { unit_of_measurement: unit }, context: { id: 'fixture', parent_id: null, user_id: null },
  });
  const readings = new Map([['switch.plug', state('switch.plug', 'on')], ['sensor.power', state('sensor.power', '42', 'W')],
    ['sensor.energy', state('sensor.energy', '12500', 'Wh')]]);
  const [plug] = discoverMiHomeDevices([{ id: 'plug', name: '插座', name_by_user: null, model: null }],
    [...readings.keys()].map(entity_id => ({ platform: 'xiaomi_home', device_id: 'plug', entity_id })), readings);
  expect(miHomeDeviceMetrics(plug, readings).map(metric => metric.id)).not.toContain(MI_HOME_COST);
  expect(miHomeDeviceMetrics(plug, readings, { entity: 'sensor.power', rate: .6 }).map(metric => metric.id)).not.toContain(MI_HOME_COST);
  const metrics = miHomeDeviceMetrics(plug, readings, { entity: 'sensor.energy', rate: .6 }, now);
  expect(metrics).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'switch.plug', value: '已开启' }),
    expect.objectContaining({ id: 'sensor.power', name: '实时功率', value: 42, unit: 'W' }),
    expect.objectContaining({ id: MI_HOME_COST, value: 7.5, unit: '元' }),
  ]));
  const start = emptyWorkspace();
  const folder = start.folders![0].id;
  const original = addMiHomeCards(start, folder, 'plug-connection', [plug]);
  const selections = new Map([['plug', [{ metricId: MI_HOME_COST, title: '插座费用' }, { metricId: 'sensor.power', title: '当前功率' }]]]);
  const next = addMiHomeCards(original, folder, 'plug-connection', [plug], selections, new Map([['plug', { entity: 'sensor.energy', rate: .6 }]]));
  expect(original.instances[0].config).toEqual({ device: 'plug' });
  assertWorkspace(next);
  expect(next.instances).toHaveLength(1);
  expect(next.cards).toHaveLength(3);
});

test('exports importable readings and preserves time as a frozen snapshot', () => {
  const file = miHomeSnapshotFile([{ name: '饭煲', model: 'fixture', metrics: [
    { id: 'sensor.local-only', name: '烹饪剩余', kind: 'time_range', end: '2026-11-29T18:03:00.000Z', observed_at: '2026-11-29T18:00:00.000Z' },
  ] }]);
  expect(file).not.toContain('sensor.local-only');
  const [device] = readMiHomeSnapshot(file, 'sample.json');
  expect(device.metrics[0]).toMatchObject({ kind: 'gauge', value: 180, unit: '秒' });
  const workspace = emptyWorkspace();
  const next = addMiHomeSnapshots(workspace, workspace.folders![0].id, [device],
    new Map([[device.id, [{ metricId: device.metrics[0].id, title: '留存的饭煲状态' }]]]));
  assertWorkspace(next);
  expect(next.cards[0].title).toBe('留存的饭煲状态');
});
