import { useEffect, useRef, useState, type FormEvent } from 'react';
import { uid, type Workspace } from '../core/model';
import { addMiHomeCards, miHomeCardTitle, miHomeDeviceMetrics, miHomeEnergyOptions, MI_HOME_COST, type CardChoices, type Electricity } from '../core/miHomeDevices';
import { addMiHomeSnapshots, miHomeSnapshotFile, readMiHomeSnapshot, type DeviceSnapshot } from '../core/miHomeSnapshot';
import { DEFAULT_MI_HOME_REGION, MI_HOME_COMPONENT, MI_HOME_REGIONS, type MiHomeRegion } from '../core/miHomeIds';
import { authorizeMiHomeDevices, discoverMiHome, finishMiHomeLogin, loadMiHomeConnection, miHomeCallback, startMiHomeLogin, type MiHomeDiscovery } from '../core/miHome';
import { download } from '../core/storage';
import { Modal } from './shared';
import { MiHomeCardPicker } from './MiHomeCardPicker';

type Choice = { metricId: string; title: string };
type RateFields = { entity: string; rate: string };
const xiaomiSetup = 'https://my.home-assistant.io/redirect/config_flow_start/?domain=xiaomi_home';
const xiaomiGuide = 'https://github.com/XiaoMi/ha_xiaomi_home/blob/main/doc/README_zh.md';

export function MiHomeDialog({ owner, workspace, folder, connectionId, onClose, onSave, onCustomSource }: {
  owner: string; workspace: Workspace; folder: string; connectionId?: string;
  onClose: () => void; onSave: (update: (current: Workspace) => Workspace, folder: string) => void; onCustomSource: () => void;
}) {
  const [id, setId] = useState(connectionId ?? '');
  const [targetFolder, setTargetFolder] = useState(folder);
  const [resume] = useState(miHomeCallback);
  const [entry, setEntry] = useState<'choose' | 'connect' | 'guide'>(() => connectionId || resume ? 'connect' : 'choose');
  const [address, setAddress] = useState('');
  const [region, setRegion] = useState<MiHomeRegion>(DEFAULT_MI_HOME_REGION);
  const [discovery, setDiscovery] = useState<MiHomeDiscovery>();
  const [snapshots, setSnapshots] = useState<DeviceSnapshot[]>();
  const [selected, setSelected] = useState<CardChoices>(new Map());
  const [cost, setCost] = useState<ReadonlyMap<string, RateFields>>(new Map());
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(() => miHomeCallback() || !!connectionId);
  const fileInput = useRef<HTMLInputElement>(null);
  const report = (error: unknown) => error instanceof Error ? error.message : '无法读取米家设备，请重试。';
  useEffect(() => {
    if (!resume && !connectionId) return;
    let active = true;
    const read = resume
      ? finishMiHomeLogin(owner).then(async ({ auth, pending }) => {
          if (active) {
            setAddress(pending.hassUrl);
            setId(pending.connectionId ?? uid());
            setTargetFolder(pending.folder);
          }
          return { ...await discoverMiHome(auth), region: pending.region ?? DEFAULT_MI_HOME_REGION };
        })
      : loadMiHomeConnection(owner, connectionId!, saved => { if (active) setAddress(saved); });
    void read.then(result => {
      if (!active) return;
      setAddress(result.auth.data.hassUrl);
      setRegion(result.region);
      setDiscovery(result);
    }).catch(error => { if (active) setNotice(report(error)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [owner, connectionId, resume]);
  const linked = new Map(workspace.instances.filter(instance => instance.componentId === MI_HOME_COMPONENT
    && instance.connectionIds?.includes(id)).map(instance => [String(instance.config.device), instance]));
  const visibleDevices = discovery?.devices.filter(device => region === 'all' || device.region === region) ?? [];
  const energyOptions = new Map(visibleDevices.map(device => [device.device, miHomeEnergyOptions(device, discovery!.states)]));
  const electricity = new Map<string, Electricity>();
  for (const [device, fields] of cost) {
    const rate = Number(fields.rate);
    if (fields.rate.trim() && Number.isFinite(rate) && rate >= 0 && energyOptions.get(device)?.some(source => source.entity === fields.entity)) {
      electricity.set(device, { entity: fields.entity, rate });
    }
  }

  const sources = snapshots ?? visibleDevices.map(device => {
    const instance = linked.get(device.device);
    const metrics = miHomeDeviceMetrics(device, discovery!.states, electricity.get(device.device));
    const properties = device.properties ?? [];
    return {
      id: device.device, name: device.name, model: device.model,
      metrics: metrics.length > 1 ? metrics.slice(1) : metrics,
      added: instance ? workspace.cards.filter(card => card.instanceId === instance.id).map(card => card.metricId) : [],
      recommended: properties.length ? properties.filter(property => property.category !== 'other' || property.entity === device.entity).map(property => property.entity) : ['main'],
    };
  });
  const choices: CardChoices = new Map(sources.map(source => [source.id,
    (selected.get(source.id) ?? []).filter(choice => source.metrics.some(metric => metric.id === choice.metricId)).map(choice => ({
      ...choice, title: choice.title.trim() || miHomeCardTitle(source.name, source.metrics.find(metric => metric.id === choice.metricId)!.name),
    }))]));
  const count = [...choices.values()].reduce((total, items) => total + items.length, 0);
  const approved = visibleDevices.filter(device => choices.get(device.device)?.length || linked.has(device.device));
  const advanced = <details className="advanced-details">
    <summary>高级选项</summary>
    <label className="field"><span>设备地区</span>
      <select value={region} disabled={busy} onChange={event => {
        setRegion(event.target.value as MiHomeRegion);
        setSelected(new Map());
        setNotice('');
      }}>
        {Object.entries(MI_HOME_REGIONS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select>
      <small>只筛选 Home Assistant 已导入的设备。</small>
    </label>
  </details>;

  async function login(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try { await startMiHomeLogin(owner, address, targetFolder, region, id || undefined); }
    catch (error) { setNotice(report(error)); setBusy(false); }
  }

  async function importSnapshot(file?: File) {
    if (!file) return;
    setNotice('');
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('设备数据文件最多 2 MB。');
      setSnapshots(readMiHomeSnapshot(await file.text(), file.name));
      setDiscovery(undefined);
      setSelected(new Map());
    } catch (error) {
      setNotice(error instanceof SyntaxError ? '请选择有效的 JSON 设备数据文件。' : report(error));
    }
  }

  function save() {
    const newDevices = snapshots
      ? snapshots.filter(device => choices.get(device.id)?.length).length
      : approved.filter(device => !linked.has(device.device)).length;
    const newComponents = snapshots ? newDevices : Number(!workspace.components.some(component => component.manifest.id === MI_HOME_COMPONENT));
    if (workspace.instances.length + newDevices > 500 || workspace.cards.length + count > 1000
        || workspace.components.length + newComponents > 100) {
      setNotice('已接近工作区上限，请减少选择的卡片或设备。');
      return;
    }
    onSave(current => {
      const destination = current.folders?.some(value => value.id === targetFolder) ? targetFolder : current.folders?.[0]?.id ?? 'default';
      return snapshots ? addMiHomeSnapshots(current, destination, snapshots, choices)
        : addMiHomeCards(current, destination, id, approved, choices, electricity);
    }, targetFolder);
  }

  async function add() {
    if (busy) return;
    if (snapshots && count) { save(); return; }
    if (!discovery || !id || !approved.length) return;
    if (linked.size && !discovery.devices.some(device => linked.has(device.device))) {
      setNotice('这次授权的 Home Assistant 中没有原来连接的设备，请核对地址和米家账号。');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await authorizeMiHomeDevices(owner, id, discovery, approved, region);
      save();
    } catch (error) { setNotice(report(error)); }
    finally { setBusy(false); }
  }

  function rateFields(device: DeviceSnapshot) {
    const options = energyOptions.get(device.id);
    if (!options?.length) return null;
    const fields = cost.get(device.id) ?? { entity: options.length === 1 ? options[0].entity : '', rate: '' };
    const setFields = (next: RateFields) => setCost(previous => new Map(previous).set(device.id, next));
    return <div className="hosted-account-form">
      {options.length > 1 && <label className="field"><span>计费用电量</span>
        <select value={fields.entity} onChange={event => setFields({ ...fields, entity: event.target.value })}>
          <option value="">选择数据源</option>
          {options.map(option => <option value={option.entity} key={option.entity}>
            {String(discovery?.states.get(option.entity)?.attributes.friendly_name ?? option.entity)}
          </option>)}
        </select>
      </label>}
      <label className="field"><span>电价（元/kWh，可选）</span>
        <input type="number" inputMode="decimal" min={0} step="any" value={fields.rate}
          onChange={event => setFields({ ...fields, rate: event.target.value })}/>
        <small>按设备报告的用电量估算电费。</small>
      </label>
    </div>;
  }

  function downloadDevice(device: DeviceSnapshot) {
    void Promise.resolve().then(() => download('mi-home-device.json', miHomeSnapshotFile([device]), 'application/json'))
      .catch(error => setNotice(report(error)));
  }
  function changeSource() {
    setId('');
    setAddress('');
    setTargetFolder(folder);
    setRegion(DEFAULT_MI_HOME_REGION);
    setSnapshots(undefined);
    setDiscovery(undefined);
    setSelected(new Map());
    setCost(new Map());
    setNotice('');
    setEntry('choose');
  }
  function chooseEntry(next: typeof entry) {
    setEntry(next);
    setNotice('');
  }

  return <Modal title="米家设备" onClose={onClose} wide>
    <div className="modal-body">
      <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={event => {
        void importSnapshot(event.target.files?.[0]);
        event.target.value = '';
      }}/>
      {discovery || snapshots ? <>
        {discovery && !snapshots && advanced}
        {snapshots && <p>文件中的读数会作为快照导入。</p>}
        {sources.length ? <MiHomeCardPicker devices={sources} selections={selected} disabled={busy}
          onSelect={(id, choices: Choice[]) => setSelected(previous => new Map(previous).set(id, choices))}
          onDownload={downloadDevice} options={snapshots ? undefined : rateFields}/>
          : <p>{region === 'all' ? '未找到可读的米家设备。请检查 Home Assistant 的 Xiaomi Home 集成。'
          : `未找到${MI_HOME_REGIONS[region]}设备。可在「高级选项」切换地区，或检查 Home Assistant 已导入的设备。`}</p>}
      </> : busy ? <p role="status">正在连接 Home Assistant…</p> : entry === 'choose' ? <div className="hosted-account-form">
        <button type="button" className="button primary" onClick={() => chooseEntry('connect')}>连接已有 Home Assistant</button>
        <button type="button" className="button secondary" onClick={() => chooseEntry('guide')}>我只用米家 App</button>
      </div> : entry === 'guide' ? <div className="hosted-account-form">
        <p>实时读取米家设备需要一台运行 Home Assistant 的 NAS 或电脑，手机可以完成后续授权。</p>
        <ol>
          <li>在 NAS 或电脑上安装 Home Assistant。<br/><a href="https://www.home-assistant.io/installation/linux/#install-home-assistant-container" target="_blank" rel="noreferrer">NAS Docker 安装</a>{' · '}<a href="https://www.home-assistant.io/installation/" target="_blank" rel="noreferrer">其他设备安装</a></li>
          <li>连接同一个 Wi-Fi，打开 Home Assistant，安装 Xiaomi Home 集成，用米家 App 同一个账号授权。<br/><a href={xiaomiGuide} target="_blank" rel="noreferrer">小米官方中文教程</a></li>
          <li>回到 Progress，连接 Home Assistant 并选择要添加的卡片。</li>
        </ol>
        <div className="hosted-account-actions">
          <button type="button" className="button primary" onClick={() => chooseEntry('connect')}>我已完成安装</button>
          <button type="button" className="button secondary" onClick={() => fileInput.current?.click()}>导入设备数据</button>
          <button type="button" className="button secondary" onClick={() => chooseEntry('choose')}>返回</button>
        </div>
      </div> : <form className="hosted-account-form" onSubmit={login}>
        <label className="field"><span>Home Assistant 地址</span>
          <input type="url" autoCapitalize="none" spellCheck={false} required value={address} onChange={event => setAddress(event.target.value)}/>
          <small>粘贴平时打开 Home Assistant 的 HTTPS 根地址。已授权的连接会自动恢复。</small>
        </label>
        <p><a href={xiaomiSetup} target="_blank" rel="noreferrer">首次授权小米账号</a></p>
        {advanced}
        <div className="hosted-account-actions">
          <button type="submit" className="button primary">登录并读取设备</button>
          <button type="button" className="button secondary" onClick={id ? changeSource : () => chooseEntry('choose')}>{id ? '更换来源' : '返回'}</button>
        </div>
      </form>}
      {!discovery && !snapshots && !busy && entry === 'choose' && <details className="advanced-details">
        <summary>导入或使用数据地址</summary>
        <div className="hosted-account-actions">
          <button type="button" className="button secondary" onClick={() => fileInput.current?.click()}>导入设备数据</button>
          <button type="button" className="button secondary" onClick={onCustomSource}>使用自定义数据 URL</button>
        </div>
      </details>}
      {notice && <p role="alert">{notice}</p>}
    </div>
    {(discovery || snapshots) && <div className="modal-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={changeSource}>更换来源</button>
      <button type="button" className="button primary" disabled={busy || (!count && !approved.length)} onClick={() => void add()}>
        {count ? `添加 ${count} 张卡片` : '确认连接'}
      </button>
    </div>}
  </Modal>;
}
