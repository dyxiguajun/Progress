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
  const themeKey = 'xigua-theme';
  const cookie = '__Secure-xg-glass';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const solid = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const asset = new URL(script.src);
  const local = /\/assets\/xigua-art\//.test(asset.pathname) && !(site === 'farm' && !location.pathname.includes('/ai-farm/'));
  const base = local && !shared ? new URL('../../', asset).href : home;
  const pages = [
    ['home', '首页', 'Home', base, 'M11 5l-7 7 7 7M4 12h16'],
    ['blog', '博客', 'Blog', base + 'blog/', 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14'],
    ['bili', '字幕', 'CC', `https://bili.${domain}/`, 'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM6 12h2m4 0h6M6 16h7m3 0h2'],
    ['progress', '进度', 'Progress', `https://progress.${domain}/`, 'M4 19v-5m5 5V8m6 11V4m5 15v-9'],
    ['farm', 'AI Farm', 'AI Farm', shared || base === home ? `https://ai-farm.${domain}/` : base + 'ai-farm/', 'M12 21v-7M4 21h16M12 17C12 9 7 8 2 8c0 6 3 9 10 9Zm0-4c0-7 3-10 10-10 0 7-4 10-10 10Z'],
  ];
  const index = id => pages.findIndex(page => page[0] === id);
  const here = index(site);
  // Several origins send no referrer. A short, client-only fragment carries
  // just the tab position. Never forward paths, identifiers or form values.
  const hint = /^#xg-from-([0-4])-(\d{13})$/.exec(location.hash);
  if (hint) {
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch {}
  }
  function incoming(from) {
    if (from < 0 || here < 0 || from === here || reduced.matches) return;
    root.dataset.xgSlide = here > from ? 'next' : 'prev';
  }
  if (hint) incoming(Number(hint[1]));
  document.addEventListener('animationend', event => {
    if (event.animationName === 'xg-glide-in') root.dataset.xgLanded = '';
  });
  let selection, departed = -1;
  function select(position) {
    if (!selection) return;
    selection.style.setProperty('--selected', position < 0 ? 0 : 1);
    if (position >= 0) selection.style.setProperty('--tab', position);
  }
  function resumeSelection(from, elapsed) {
    if (!selection || reduced.matches || from <= 0 || here <= 0 || from === here ||
        elapsed < 0 || elapsed >= 350 || !selection.animate) return;
    const slide = selection.animate([from, here].map(tab => ({ transform: `translateX(${100 * tab}%)` })),
      { id: 'xg-handoff', duration: 350, easing: 'cubic-bezier(.22,.78,.2,1)' });
    slide.currentTime = elapsed;
  }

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

  function writeSharedCookie(nextEnabled) {
    if (!shared) return;
    const value = nextEnabled ? '1' : '0';
    if (readShared() === value) return;
    try { document.cookie = `${cookie}=${value}; Domain=${domain}; Path=/; Secure; SameSite=Lax; Max-Age=31536000`; }
    catch { /* Storage-restricted contexts retain the local control. */ }
  }

  function publish(nextEnabled) {
    if (!owner || site !== 'home') return;
    writeSharedCookie(nextEnabled);
  }

  function readThemeMode() {
    const attr = root.dataset.theme;
    if (attr === 'light' || attr === 'dark') return attr;
    try {
      const stored = localStorage.getItem(themeKey);
      if (stored === 'light' || stored === 'dark') return stored;
    } catch { /* Use system default. */ }
    return 'auto';
  }

  function applyThemeMode(mode) {
    const normalized = mode === 'light' || mode === 'dark' ? mode : 'auto';
    if (normalized === 'auto') delete root.dataset.theme;
    else root.dataset.theme = normalized;
    try { localStorage.setItem(themeKey, normalized); } catch { /* Ignore quota/privacy blocks. */ }
    const legacySelect = document.getElementById('theme') || document.getElementById('theme-select');
    if (legacySelect instanceof HTMLSelectElement && legacySelect.value !== normalized) {
      legacySelect.value = normalized;
      legacySelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    paint();
    syncDrawerControls();
  }

  let enabled = readPreference();
  let nav;
  let lens;
  let importing = false;
  let drawer;
  let drawerWave;
  let activeTrigger = null;

  function setGlassPreference(nextEnabled) {
    enabled = Boolean(nextEnabled);
    try { localStorage.setItem(key, enabled ? 'true' : 'false'); } catch { /* Ignore. */ }
    writeSharedCookie(enabled);
    paint();
    syncDrawerControls();
    window.dispatchEvent(new CustomEvent('xigua:glass-change', { detail: { enabled } }));
  }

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

  function syncDrawerControls() {
    if (!drawer) return;
    const mode = readThemeMode();
    const order = ['auto', 'light', 'dark'];
    const seg = drawer.querySelector('[data-xg-theme-seg]');
    if (seg) seg.dataset.xgIndex = String(Math.max(0, order.indexOf(mode)));
    for (const radio of drawer.querySelectorAll('input[name="xg-theme-mode"]')) {
      radio.checked = radio.value === mode;
    }
    const glassToggle = drawer.querySelector('[data-xg-glass-switch]');
    if (glassToggle) glassToggle.checked = enabled;
  }

  function refresh() {
    if (site !== 'home') enabled = readPreference();
    paint();
    syncDrawerControls();
  }

  function translate() {
    if (!nav) return;
    const en = root.lang.startsWith('en');
    nav.setAttribute('aria-label', en ? 'XiGua sites' : '全站导航');
    for (const [i, link] of [...nav.querySelectorAll('a')].entries()) {
      const [id, zh, english] = pages[i];
      const label = en ? english : zh;
      link.querySelector('.xg-label').textContent = label;
      link.title = id === 'home' ? (en ? 'Back to Home' : '返回首页') :
        en ? label : ({ bili: 'B 站字幕提取', progress: '进度 · Progress', farm: 'AI Farm 演示' }[id] || label);
      if (id === 'home') link.setAttribute('aria-label', link.title);
    }
  }

  async function openDrawer(triggerEl) {
    if (!drawer) mountDrawer();
    activeTrigger = triggerEl || document.activeElement;
    syncDrawerControls();
    if (!drawer.open) drawer.showModal();
    requestAnimationFrame(() => { drawer.dataset.expanded = 'true'; });
    if (!reduced.matches) {
      import(new URL(`motion.js${asset.search}`, asset).href).then(({ mountNullWave }) => {
        if (!drawerWave) drawerWave = mountNullWave(drawer, { axis: 'x', distance: 320 });
        else drawerWave.replay();
      }).catch(() => {});
    }
  }

  function closeDrawer() {
    if (!drawer?.open) return;
    delete drawer.dataset.expanded;
    if (reduced.matches) {
      drawer.close();
      return;
    }
    setTimeout(() => { if (drawer.open) drawer.close(); }, 180);
  }

  function mountDrawer() {
    if (drawer || document.getElementById('xg-settings')) return;
    drawer = document.createElement('dialog');
    drawer.id = 'xg-settings';
    drawer.setAttribute('aria-labelledby', 'xg-settings-title');
    drawer.innerHTML = `
      <div class="xg-drawer-head" data-xg-rig>
        <h2 id="xg-settings-title">外观与偏好</h2>
        <button type="button" class="xg-drawer-close" aria-label="关闭设置">×</button>
      </div>
      <div class="xg-drawer-body">
        <fieldset class="xg-drawer-group" data-xg-rig>
          <legend>配色方案</legend>
          <div class="xg-seg" data-xg-theme-seg data-xg-index="0">
            <label><input type="radio" name="xg-theme-mode" value="auto"><span>跟随系统</span></label>
            <label><input type="radio" name="xg-theme-mode" value="light"><span>浅色</span></label>
            <label><input type="radio" name="xg-theme-mode" value="dark"><span>深色</span></label>
          </div>
        </fieldset>
        <div data-xg-rig>
          <label class="xg-switch-row">
            <span>Liquid Glass<small>跨站光学边缘与轻量折射材质</small></span>
            <input type="checkbox" role="switch" class="xg-switch-input" aria-label="Liquid Glass" data-xg-glass-switch>
          </label>
        </div>
        <div data-xg-settings-extra></div>
      </div>
    `;
    drawer.querySelector('.xg-drawer-close').addEventListener('click', closeDrawer);
    drawer.addEventListener('change', event => {
      const target = event.target;
      if (target.name === 'xg-theme-mode') applyThemeMode(target.value);
      else if (target.hasAttribute('data-xg-glass-switch')) setGlassPreference(target.checked);
    });
    drawer.addEventListener('cancel', event => {
      if (reduced.matches) return;
      event.preventDefault();
      closeDrawer();
    });
    drawer.addEventListener('click', event => {
      if (event.target !== drawer) return;
      const r = drawer.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
        closeDrawer();
      }
    });
    drawer.addEventListener('close', () => {
      delete drawer.dataset.expanded;
      if (activeTrigger instanceof HTMLElement && activeTrigger.isConnected) {
        activeTrigger.focus({ preventScroll: true });
      }
      activeTrigger = null;
    });
    document.body.append(drawer);
    syncDrawerControls();
  }

  function mountSettingsTrigger() {
    if (['home', 'about', 'blog', 'credits'].includes(site)) return;
    mountDrawer();
    const existing = [...document.querySelectorAll('[data-xg-settings-trigger]')];
    if (existing.length) {
      for (const btn of existing) {
        btn.addEventListener('click', event => {
          event.preventDefault();
          openDrawer(btn);
        });
      }
      return;
    }
    if (document.querySelector('.xg-settings-toggle')) return;
    const slot = document.querySelector('[data-xg-settings-slot]');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xg-settings-toggle';
    if (!slot) btn.dataset.floating = '';
    btn.title = '外观设置';
    btn.setAttribute('aria-label', '外观设置');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-controls', 'xg-settings');
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M10 3.4h4l.4 2.2 1.6.9 2.1-.7 2 3.5-1.7 1.5v1.9l1.7 1.5-2 3.5-2.1-.7-1.6.9-.4 2.3h-4l-.4-2.3-1.6-.9-2.1.7-2-3.5 1.7-1.5v-1.9L3.9 9.3l2-3.5L8 6.5l1.6-.9L10 3.4Z"/></svg>';
    btn.addEventListener('click', () => openDrawer(btn));
    if (slot) slot.append(btn);
    else nav.after(btn);
  }

  function mount() {
    if (native()) {
      observer.disconnect();
      delete root.dataset.xgSite;
      delete root.dataset.xgTone;
      delete root.dataset.liquidGlass;
      return;
    }
    // Home still owns the shared appearance preference, but has no tab strip.
    if (site === 'home') return;
    nav = document.createElement('nav');
    nav.id = 'xg-nav';
    // Only introduce the strip when leaving Home, not on every tab switch.
    if (hint ? hint[1] === '0' : owner && document.referrer === home) {
      nav.dataset.dock = '';
    }
    selection = document.createElement('span');
    selection.className = 'xg-selection';
    selection.setAttribute('aria-hidden', 'true');
    select(here);
    nav.append(selection);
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
      const lift = document.createElement('span');
      lift.className = 'xg-lift';
      lift.append(svg);
      const label = document.createElement('span');
      label.className = 'xg-label';
      link.append(lift, label);
      nav.append(link);
    }
    translate();
    const skip = document.querySelector('body > .skip-link');
    if (skip) skip.after(nav);
    else document.body.prepend(nav);
    if (hint) resumeSelection(Number(hint[1]), Date.now() - Number(hint[2]));
    mountSettingsTrigger();
    updateLens();
  }

  window.xiguaShell = {
    getGlass: () => enabled,
    setGlass: setGlassPreference,
    getTheme: readThemeMode,
    setTheme: applyThemeMode,
    openSettings: openDrawer,
  };

  root.dataset.xgSite = site;
  // The browser owns the trip. Keep the old document readable until commit,
  // including when the next origin is slow, cancelled or replaced by another click.
  let pending, expiry, delay;
  const warmed = new Set();
  function warm(event) {
    if (!owner || navigator.connection?.saveData) return;
    const link = event.target.closest?.('a[data-about-link], #xg-nav a, .links a.item, .facet-up');
    if (!link || link.origin !== location.origin) return;
    // Only public, same-origin static files. Never prefetch a session, article or API.
    const files = {
      '/About/': ['About/facet.css?v=solo-1', 'About/facet.js?v=solo-1'],
      '/blog/': ['assets/app.js?v=slide-1', 'assets/style.css?v=slide-1', 'assets/xigua-art/shell.css?v=slide-1'],
      '/': ['assets/home-ui.css?v=tabs-1', 'assets/xigua-art/page-motion.css?v=slide-1'],
    }[link.pathname];
    if (!files || warmed.has(link.pathname) || link.pathname === location.pathname) return;
    warmed.add(link.pathname);
    for (const file of files) {
      const hint = document.createElement('link');
      hint.rel = 'prefetch';
      hint.href = new URL(file, home);
      document.head.append(hint);
    }
  }
  for (const name of ['pointerover', 'pointerdown', 'focusin']) document.addEventListener(name, warm, { passive: true });
  function settle() {
    clearTimeout(expiry);
    clearTimeout(delay);
    pending?.removeAttribute('data-waiting');
    pending?.removeAttribute('data-pending');
    pending = undefined;
    delete root.dataset.xgLeave;
    select(here);
  }
  function plainLink(event) {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const a = event.target.closest?.('#xg-nav a, .links a.item');
    if (a && (!a.target || a.target === '_self') && !a.hasAttribute('download')) return a;
  }
  window.addEventListener('click', event => {
    const link = plainLink(event);
    if (!link) return;
    if (pending === link && !link.hasAttribute('data-waiting')) {
      event.preventDefault();
      return;
    }
    const target = pages.findIndex(page => page[3] === link.href);
    if (target < 0) return;
    const changing = pending;
    settle();
    if (link.href === location.href && nav?.contains(link)) {
      if (changing) window.stop();
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: reduced.matches ? 'instant' : 'smooth' });
      return;
    }
    if (link.origin === location.origin && link.pathname === location.pathname && link.search === location.search) return;
    pending = link;
    link.setAttribute('data-pending', '');
    selection?.getAnimations().find(a => a.id === 'xg-handoff')?.cancel();
    select(target);
    if (here >= 0 && here !== target && !reduced.matches) {
      root.dataset.xgLeave = target > here ? 'next' : 'prev';
      const href = link.href;
      link.hash = `xg-from-${here}-${Date.now()}`;
      setTimeout(() => { link.href = href; }, 0);
    }
    delay = setTimeout(() => link.setAttribute('data-waiting', ''), 180);
    expiry = setTimeout(settle, 12000);
  });
  addEventListener('pagehide', () => {
    departed = pending ? pages.findIndex(page => page[3] === pending.href.split('#')[0]) : -1;
    delete root.dataset.xgLanded;
    delete root.dataset.xgSlide;
    nav?.removeAttribute('data-dock');
    settle();
  });
  addEventListener('pageshow', event => {
    if (!event.persisted) return;
    settle();
    incoming(departed);
    resumeSelection(departed, 0);
    departed = -1;
  });
  addEventListener('keydown', event => { if (event.key === 'Escape') settle(); });
  window.navigation?.addEventListener('navigate', event => {
    const target = pending;
    if (target && event.destination.url === target.href) {
      event.signal.addEventListener('abort', () => { if (pending === target) settle(); }, { once: true });
    }
  });
  const initialTheme = readThemeMode();
  if (initialTheme !== 'auto' && !root.dataset.theme) root.dataset.theme = initialTheme;
  paint();
  publish(enabled);
  const observer = new MutationObserver(records => {
    if (site === 'home' && records.some(record => record.attributeName === 'data-liquid-glass')) {
      enabled = root.hasAttribute('data-liquid-glass');
      publish(enabled);
    }
    if (records.some(record => record.attributeName === 'lang')) translate();
    paint();
    syncDrawerControls();
  });
  observer.observe(root, { attributes: true, attributeFilter: site === 'home'
    ? ['class', 'data-liquid-glass'] : ['data-theme', 'lang'] });
  // interactive fires before deferred page modules (including the wallpaper).
  if (document.readyState === 'loading') document.addEventListener('readystatechange', mount, { once: true });
  else mount();
  system.addEventListener('change', paint);
  solid.addEventListener('change', updateLens);
  addEventListener('pageshow', refresh);
  addEventListener('storage', event => { if (event.key === key || event.key === themeKey || event.key === null) refresh(); });
  document.addEventListener('visibilitychange', () => document.hidden ? updateLens() : refresh());
  if (shared && !owner) {
    addEventListener('focus', refresh);
    window.cookieStore?.addEventListener('change', event => {
      if ([...event.changed, ...event.deleted].some(entry => entry.name === cookie)) refresh();
    });
  }
})();
