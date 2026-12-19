// The public sites ship this file locally. No cross-origin script, iframe or account API.
(() => {
  'use strict';
  const root = document.documentElement;
  const script = document.currentScript;
  const site = script?.dataset.site;
  const native = () => root.dataset.platform === 'android' || window.Capacitor?.isNativePlatform?.();
  if (!site || document.getElementById('xg-nav') || native()) return;

  const domain = 'dyxiguajun.dpdns.org';
  const home = `https://home.${domain}/`;
  const publicSites = ['home', 'bili', 'progress', 'ai-farm'];
  const shared = publicSites.some(name => location.origin === `https://${name}.${domain}`);
  const owner = shared && location.origin + '/' === home;
  const key = 'xigua-liquid-glass';
  const cookie = '__Secure-xg-glass';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const solid = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const asset = new URL(script.src);
  const local = /\/assets\/xigua-art\//.test(asset.pathname) && !(site === 'farm' && !location.pathname.includes('/ai-farm/'));
  const base = local && !shared ? new URL('../../', asset).href : home;
  const pages = [
    ['home', '首页', 'Home', base, 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z'],
    ['blog', '博客', 'Blog', base + 'blog/', 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14'],
    ['bili', '字幕', 'CC', `https://bili.${domain}/`, 'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM6 12h2m4 0h6M6 16h7m3 0h2'],
    ['progress', '进度', 'Progress', `https://progress.${domain}/`, 'M4 19v-5m5 5V8m6 11V4m5 15v-9'],
    ['farm', 'AI Farm', 'AI Farm', shared || base === home ? `https://ai-farm.${domain}/` : base + 'ai-farm/', 'M12 21v-7M4 21h16M12 17C12 9 7 8 2 8c0 6 3 9 10 9Zm0-4c0-7 3-10 10-10 0 7-4 10-10 10Z'],
    ['about', '关于', 'About', base + 'About/', 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0'],
  ];

  function readShared() {
    if (!shared) return null;
    try { return document.cookie.match(/(?:^|;\s*)__Secure-xg-glass=([01])(?:;|$)/)?.[1] ?? null; }
    catch { return null; }
  }

  function readPreference() {
    if (shared && !owner) {
      const flag = readShared();
      if (flag !== null) return flag === '1';
    }
    try { return localStorage.getItem(key) === 'true'; }
    catch { return readShared() === '1'; }
  }

  // Home alone publishes one non-sensitive bit. Local light/dark controls remain independent.
  function publish(enabled) {
    if (!owner || site !== 'home') return;
    const value = enabled ? '1' : '0';
    if (readShared() === value) return;
    try { document.cookie = `${cookie}=${value}; Domain=${domain}; Path=/; Secure; SameSite=Lax; Max-Age=31536000`; }
    catch { /* Storage-restricted contexts retain the local control. */ }
  }

  let enabled = readPreference();
  let nav;
  let lens;
  let importing = false;
  function updateLens() {
    if (!nav) return;
    const visible = enabled && !solid.matches && !document.hidden && site !== 'about' && site !== 'credits';
    if (!visible) {
      lens?.();
      lens = null;
    } else if (!lens && !importing) {
      importing = true;
      import(new URL(`lens.js${asset.search}`, asset).href).then(({ mountLens }) => {
        if (enabled && !solid.matches && !document.hidden) lens = mountLens(nav);
      }).catch(() => { /* Keep the layered CSS material when canvas is unavailable. */ })
        .finally(() => { importing = false; });
    }
  }

  function paint() {
    if (native()) return;
    const scheme = site === 'about' || root.classList.contains('dark') ? 'dark'
      : root.classList.contains('light') ? 'light' : root.dataset.theme;
    const tone = scheme === 'dark' || (scheme !== 'light' && system.matches) ? 'dark' : 'light';
    if (root.dataset.xgTone !== tone) root.dataset.xgTone = tone;
    if (enabled && root.dataset.liquidGlass !== tone) root.dataset.liquidGlass = tone;
    if (!enabled && root.hasAttribute('data-liquid-glass')) delete root.dataset.liquidGlass;
    updateLens();
  }

  function refresh() {
    if (site !== 'home') enabled = readPreference();
    paint();
  }
  function translate() {
    if (!nav) return;
    const en = root.lang.startsWith('en');
    nav.setAttribute('aria-label', en ? 'XiGua sites' : '全站导航');
    for (const [i, link] of [...nav.querySelectorAll('a')].entries()) {
      const [id, zh, english] = pages[i];
      const label = en ? english : zh;
      link.querySelector('span').textContent = label;
      link.title = en ? label : ({ bili: 'B 站字幕提取', progress: '进度 · Progress', farm: 'AI Farm 演示' }[id] || label);
    }
  }
  function mount() {
    if (native()) {
      observer.disconnect();
      delete root.dataset.xgSite;
      delete root.dataset.xgTone;
      delete root.dataset.liquidGlass;
      return;
    }
    nav = document.createElement('nav');
    nav.id = 'xg-nav';
    for (const [id, , , href, path] of pages) {
      const link = document.createElement('a');
      link.dataset.xgLink = id;
      if (id === 'home') link.dataset.xgHome = '';
      if (id === site) link.setAttribute('aria-current', 'page');
      link.href = href;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const outline = document.createElementNS(svg.namespaceURI, 'path');
      outline.setAttribute('d', path);
      svg.append(outline);
      link.append(svg, document.createElement('span'));
      nav.append(link);
    }
    translate();
    const skip = document.querySelector('body > .skip-link');
    if (skip) skip.after(nav);
    else document.body.prepend(nav);
    updateLens();
  }

  root.dataset.xgSite = site;
  paint();
  publish(enabled);
  const observer = new MutationObserver(records => {
    if (site === 'home' && records.some(record => record.attributeName === 'data-liquid-glass')) {
      enabled = root.hasAttribute('data-liquid-glass');
      publish(enabled);
    }
    if (records.some(record => record.attributeName === 'lang')) translate();
    paint();
  });
  observer.observe(root, { attributes: true, attributeFilter: site === 'home'
    ? ['class', 'data-liquid-glass'] : ['data-theme', 'lang'] });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
  system.addEventListener('change', paint);
  solid.addEventListener('change', updateLens);
  addEventListener('pageshow', refresh);
  addEventListener('storage', event => { if (event.key === key || event.key === null) refresh(); });
  document.addEventListener('visibilitychange', () => document.hidden ? updateLens() : refresh());
  if (shared && !owner) {
    addEventListener('focus', refresh);
    window.cookieStore?.addEventListener('change', event => {
      if ([...event.changed, ...event.deleted].some(entry => entry.name === cookie)) refresh();
    });
  }
})();
