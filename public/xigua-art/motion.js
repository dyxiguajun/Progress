// AE-style Parent-Child Null Object Choreography Engine (zero dependencies).
// Motion never mutates the interactive child's own transform/hover/focus state:
//   [data-xg-slot]   -> Outer Layout Null (owns footprint, 300ms hold & reflow)
//   [data-xg-rig]    -> Middle Motion Null (owns spring entrance / exit travel)
//   [data-xg-reveal] -> Mask Reveal Null (owns 0fr -> 1fr smooth unfurl)

const START_X = 360;
const START_Y = 20;
const TARGET_MS = 180;
const SIM_MS = 650;
const PLAY_MS = 980;
const STAGGER_MS = 45;
const MASS = 1;
const STIFFNESS = 810;
const DAMPING = 30;

export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function sampleSpring() {
  let pos = 1;
  let vel = 0;
  let t = 0;
  const dt = 0.001;
  const samples = [{ t, pos }];
  const targetAt = ms => Math.max(0, 1 - ms / TARGET_MS) ** 2;
  const accel = (target, p, v) => (STIFFNESS * (target - p) - DAMPING * v) / MASS;

  while (t < SIM_MS || Math.abs(pos) > 0.0002 || Math.abs(vel) > 0.003) {
    const midP = pos + (vel * dt) / 2;
    const midV = vel + (accel(targetAt(t), pos, vel) * dt) / 2;
    pos += midV * dt;
    vel += accel(targetAt(t + 0.5), midP, midV) * dt;
    t += 1;
    if (t % 4 === 0) samples.push({ t, pos });
  }
  if (samples.at(-1).t === t) samples.pop();
  samples.push({ t, pos: 0 });
  return {
    duration: (PLAY_MS * t) / SIM_MS,
    samples: samples.map(s => ({ offset: s.t / t, pos: s.pos })),
  };
}

let cachedSpring;
const waveCache = new Map();

function buildWave(axis = 'x', distance = axis === 'x' ? START_X : START_Y, fade = axis === 'y') {
  const key = `${axis}:${distance}:${fade}`;
  if (waveCache.has(key)) return waveCache.get(key);
  cachedSpring ??= sampleSpring();
  const keyframes = cachedSpring.samples.map(({ offset, pos }) => {
    const d = (pos * distance).toFixed(2);
    const frame = {
      offset,
      translate: axis === 'x' ? `${d}px 0` : `0 ${d}px`,
    };
    if (fade) frame.opacity = Math.min(1, Math.max(0, 1 - pos * 0.92)).toFixed(3);
    return frame;
  });
  const wave = { duration: cachedSpring.duration, keyframes };
  waveCache.set(key, wave);
  return wave;
}

export function playNullRig(rig, { axis = 'x', distance, delay = 0, fade } = {}) {
  if (!rig || reducedMotion() || typeof rig.animate !== 'function') return null;
  const wave = buildWave(axis, distance ?? (axis === 'x' ? START_X : START_Y), fade ?? (axis === 'y'));
  return rig.animate(wave.keyframes, {
    id: 'xg-null-spring',
    duration: wave.duration,
    delay,
    fill: 'backwards',
  });
}

export function mountNullWave(surface, { axis = 'x', distance, stagger = STAGGER_MS, fade } = {}) {
  if (!surface) return { cancel() {}, replay() {} };
  const seen = new WeakSet();
  const active = new Map();
  let nextAt = 0;

  function sweep() {
    if (reducedMotion()) return;
    for (const [rig, anim] of active) {
      if (!surface.contains(rig)) {
        anim.cancel();
        active.delete(rig);
      }
    }
    const rigs = [...surface.querySelectorAll('[data-xg-rig]')].filter(rig => {
      if (seen.has(rig) || rig.closest('[hidden], [data-xg-slot-hidden="true"]')) return false;
      const scope = rig.closest('[data-xg-wave]');
      return !scope || scope === surface;
    });
    if (!rigs.length) return;
    const now = performance.now();
    const lead = Math.max(0, nextAt - now);
    nextAt = now + lead + rigs.length * stagger;
    rigs.forEach((rig, idx) => {
      seen.add(rig);
      const anim = playNullRig(rig, { axis, distance, delay: lead + idx * stagger, fade });
      if (!anim) return;
      active.set(rig, anim);
      anim.onfinish = () => {
        anim.cancel();
        active.delete(rig);
      };
    });
  }

  const observer = new MutationObserver(sweep);
  observer.observe(surface, { childList: true, subtree: true });
  sweep();

  return {
    replay() {
      nextAt = 0;
      for (const anim of active.values()) anim.cancel();
      active.clear();
      for (const rig of surface.querySelectorAll('[data-xg-rig]')) seen.delete(rig);
      sweep();
    },
    cancel() {
      observer.disconnect();
      for (const anim of active.values()) anim.cancel();
      active.clear();
    },
  };
}

function copyComputed(source, target) {
  const style = getComputedStyle(source);
  for (const prop of style) {
    if (!/^(--|animation|transition)/.test(prop)) {
      target.style.setProperty(prop, style.getPropertyValue(prop));
    }
  }
}

function ensureFallLayer(host) {
  const root = host?.closest('dialog[open]') || document.body;
  let layer = root.querySelector(':scope > [data-xg-fall-layer]');
  if (!layer) {
    layer = document.createElement('div');
    layer.dataset.xgFallLayer = '';
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    Object.assign(layer.style, {
      position: 'fixed',
      inset: '0',
      overflow: 'clip',
      pointerEvents: 'none',
      zIndex: '60',
    });
    root.append(layer);
  }
  return layer;
}

export async function dropNullSlot(slot, { holdMs = 300, reflowMs = 280 } = {}) {
  if (!slot) return;
  const target = slot.querySelector('[data-xg-rig]') || slot.firstElementChild || slot;
  if (reducedMotion() || typeof target.animate !== 'function') return;

  const bounds = target.getBoundingClientRect();
  const slotBounds = slot.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;

  const ghost = target.cloneNode(true);
  copyComputed(target, ghost);
  const srcNodes = target.querySelectorAll('*');
  ghost.querySelectorAll('*').forEach((node, i) => {
    if (srcNodes[i]) copyComputed(srcNodes[i], node);
    node.removeAttribute('id');
  });
  ghost.removeAttribute('id');
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    position: 'absolute',
    inset: `${bounds.top}px auto auto ${bounds.left}px`,
    boxSizing: 'border-box',
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
    margin: '0',
    transform: 'none',
    translate: 'none',
    rotate: 'none',
    scale: 'none',
    transformOrigin: 'center',
    pointerEvents: 'none',
  });

  slot.style.blockSize = `${slotBounds.height}px`;
  slot.style.overflow = 'hidden';
  slot.inert = true;
  target.style.visibility = 'hidden';

  const layer = ensureFallLayer(slot);
  layer.append(ghost);

  const vx = (Math.random() - 0.5) * 320;
  const vy = (Math.random() - 0.7) * 190;
  const spin = (Math.random() < 0.5 ? -1 : 1) * (7 + Math.random() * 9);
  const gravity = 4200;
  const distance = innerHeight - bounds.top + bounds.height + bounds.width * 0.2;
  const durationSec = (Math.sqrt(vy ** 2 + 2 * gravity * distance) - vy) / gravity;
  const frames = Array.from({ length: 17 }, (_, i) => {
    const p = i / 16;
    const t = p * durationSec;
    return {
      transform: `translate(${(vx * t).toFixed(1)}px, ${(vy * t + 0.5 * gravity * t * t).toFixed(1)}px) rotate(${(spin * p).toFixed(2)}deg)`,
    };
  });

  const fall = ghost.animate(frames, { id: 'xg-null-fall', duration: durationSec * 1000, fill: 'forwards' });
  const cleanup = () => {
    ghost.remove();
    if (!layer.firstElementChild) layer.remove();
    fall.cancel();
  };
  fall.finished.then(cleanup, cleanup);

  await new Promise(resolve => setTimeout(resolve, holdMs));
  if (!slot.isConnected) return;
  const shrink = slot.animate(
    [
      { blockSize: `${slotBounds.height}px`, opacity: 1 },
      { blockSize: '0px', marginBlockStart: '0px', marginBlockEnd: '0px', paddingBlock: '0px', opacity: 0 },
    ],
    { duration: reflowMs, easing: 'cubic-bezier(0.25, 0.72, 0.28, 1)', fill: 'forwards' },
  );
  try {
    await shrink.finished;
  } catch {
    /* Detached before completion. */
  } finally {
    shrink.cancel();
  }
}

export function transitionSlotVisibility(slot, show, { staggerIndex = 0 } = {}) {
  if (!slot) return;
  const currentlyHidden = slot.hidden || slot.dataset.xgSlotHidden === 'true';
  if (show && !currentlyHidden) return;
  if (!show && currentlyHidden) return;

  const rig = slot.querySelector('[data-xg-rig]') || slot;
  if (reducedMotion() || typeof slot.animate !== 'function') {
    slot.hidden = !show;
    delete slot.dataset.xgSlotHidden;
    return;
  }

  if (show) {
    slot.hidden = false;
    delete slot.dataset.xgSlotHidden;
    playNullRig(rig, { axis: 'y', distance: 16, delay: staggerIndex * 36, fade: true });
  } else {
    const h = slot.getBoundingClientRect().height;
    if (!h) {
      slot.hidden = true;
      return;
    }
    slot.dataset.xgSlotHidden = 'true';
    slot.style.overflow = 'hidden';
    const rigExit = rig !== slot
      ? rig.animate([{ translate: '0 0', opacity: 1 }, { translate: '18px 0', opacity: 0 }],
        { duration: 170, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)', fill: 'forwards' })
      : null;
    const slotExit = slot.animate([{ blockSize: `${h}px` }, { blockSize: '0px', paddingBlock: '0px', marginBlock: '0px' }],
      { duration: 220, easing: 'cubic-bezier(0.25, 0.72, 0.28, 1)' });
    slotExit.onfinish = () => {
      rigExit?.cancel();
      slotExit.cancel();
      slot.style.overflow = '';
      if (slot.dataset.xgSlotHidden === 'true') {
        slot.hidden = true;
        delete slot.dataset.xgSlotHidden;
      }
    };
  }
}
