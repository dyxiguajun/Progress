// Native document swaps own navigation. Only decorate visible, non-scrolling content.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const root = document.documentElement;

function section(url) {
  const path = new URL(url).pathname;
  if (path.includes("/blog/community/")) return 5;
  if (path.includes("/subscribe/")) return 4;
  if (path.includes("/tags/")) return 3;
  if (path.endsWith("/blog/")) return 1;
  if (path.includes("/blog/")) return 2;
  return path.endsWith('/plan.html') ? 1 : 0;
}

function isBackwards() {
  const activation = window.navigation?.activation;
  const from = activation?.from;
  if (!from?.url) return false;
  if (activation.navigationType === 'traverse' && from.index >= 0 && activation.entry) {
    return from.index > activation.entry.index;
  }
  return section(from.url) > section(location.href);
}

function visibleRows(selector) {
  const rows = [];
  for (const element of document.querySelectorAll(selector)) {
    if (element.closest('[inert], [hidden]') || element.style.viewTransitionName) continue;
    const box = element.getBoundingClientRect();
    if (box.width && box.height && box.bottom > 0 && box.top < innerHeight && box.height < innerHeight * 1.4) {
      rows.push({ element, top: box.top, left: box.left });
      if (rows.length === 8) break;
    }
  }
  return rows.sort((a, b) => a.top - b.top || a.left - b.left).map(row => row.element);
}

// The page owns its normal entrance (Home, article rows or the Farm spring rig).
// Browser-tab returns are a shorter lift, not a fresh mount or a replay of every animation.
export function mountPageMotion(selector, { enter = false } = {}) {
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  const animations = new Set();
  let hidden = document.hidden;
  let frame;
  let outgoing;

  function cancel() {
    cancelAnimationFrame(frame);
    for (const animation of animations) animation.cancel();
    animations.clear();
  }

  function canPlay() {
    return !reduced.matches && !document.hidden && !root.hasAttribute('data-facet-return') &&
      !document.querySelector('dialog[open], .search-layer[data-open="true"], #main[inert]');
  }

  function arrive(resume) {
    cancel();
    if (!canPlay() || (!resume && root.hasAttribute('data-xg-slide')) || !Element.prototype.animate) return;
    const style = getComputedStyle(root);
    const time = token => parseFloat(style.getPropertyValue('--xigua-motion-' + token));
    const duration = time(resume ? 'panel' : 'enter');
    if (!duration) return;
    const stagger = (time('stagger') || 0) * (resume ? .5 : 1);
    const easing = style.getPropertyValue('--xigua-ease-out').trim() || 'ease-out';
    visibleRows(selector).forEach((row, index) => {
      const animation = row.animate([
        { opacity: resume ? .76 : 0, translate: resume ? '0 5px' : '0 16px' },
        { opacity: 1, translate: '0 0' },
      ], { id: resume ? 'xg-tab-return' : 'xg-page-enter', duration, easing,
        delay: Math.min(index, 5) * stagger, fill: 'backwards' });
      animations.add(animation);
      animation.onfinish = animation.oncancel = () => animations.delete(animation);
    });
  }

  function direction() {
    root.toggleAttribute('data-xg-back', isBackwards());
  }

  function clearRows() {
    outgoing?.forEach(row => row.style.removeProperty('view-transition-name'));
    outgoing = undefined;
  }

  // Use the outgoing snapshot, not delayed clicks. No timer, fake overlay or history writes.
  window.addEventListener('pageswap', event => {
    const transition = event.viewTransition;
    if (!transition) return;
    // Skip on the departing page, before Chrome hands the snapshot to a document
    // that deliberately opts out (notably the dedicated Home ↔ About avatar flight).
    transition.ready.catch(() => {});
    const destination = event.activation?.entry?.url;
    if (!canPlay() || root.hasAttribute('data-xg-leave') || (destination && new URL(destination).pathname.includes('/About/'))) {
      transition.skipTransition();
      return;
    }
    cancel();
    outgoing = visibleRows(selector);
    outgoing.forEach((row, i) => { row.style.viewTransitionName = `xg-exit-${i}`; });
    const batch = outgoing;
    const clean = () => { if (outgoing === batch) clearRows(); };
    transition.finished.then(clean, clean);
  }, options);
  window.addEventListener('pagereveal', event => {
    clearRows();
    direction();
    if (reduced.matches) event.viewTransition?.skipTransition();
  }, options);
  window.addEventListener('pagehide', cancel, options);
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      clearRows();
      direction();
    }
  }, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hidden = true;
      cancel();
    } else if (hidden && !outgoing) {
      hidden = false;
      frame = requestAnimationFrame(() => arrive(true));
    }
  }, options);
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      cancel();
      document.activeViewTransition?.skipTransition();
    }
  }, options);
  direction();
  if (enter) arrive(false);
  return { cancel, dispose() { lifetime.abort(); cancel(); clearRows(); } };
}
