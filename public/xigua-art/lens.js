// A single wallpaper lens, not a screenshot of the document. The strip is
// resampled only when its source or size changes; no GPU context or ticker.
const wallpaper = 'body > img.xigua-wallpaper, .wallpaper-images > img.bg:not(.bg-underlay)';
const fallback = value => Number.isFinite(value) ? value : .5;
const clamp = (x, max) => Math.min(max, Math.max(0, Math.round(x)));

function draw(target, source, rect, dark) {
  const w = target.width, h = target.height;
  const frame = source.getBoundingClientRect();
  const zoom = Math.max(frame.width / source.naturalWidth, frame.height / source.naturalHeight);
  const [x, y] = getComputedStyle(source).objectPosition.split(' ').map(p => fallback(parseFloat(p) / 100));
  if (!(zoom > 0)) return;
  const left = (rect.left - frame.left - (frame.width - source.naturalWidth * zoom) * x) / zoom;
  const top = (rect.top - frame.top - (frame.height - source.naturalHeight * zoom) * y) / zoom;

  // A low-frequency base gives frost without an animated filter on the page.
  const scratch = document.createElement('canvas');
  scratch.width = Math.ceil(w / 4);
  scratch.height = Math.ceil(h / 4);
  const ctx = target.getContext('2d', { willReadFrequently: true });
  const sample = scratch.getContext('2d');
  if (!ctx || !sample) return;
  sample.drawImage(source, left, top, rect.width / zoom, rect.height / zoom, 0, 0, scratch.width, scratch.height);
  ctx.drawImage(scratch, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h).data;
  const image = ctx.createImageData(w, h);
  const radius = h / 2;
  for (let py = 0; py < h; py++) {
    const dy = py + .5 - radius;
    for (let px = 0; px < w; px++) {
      const dx = px + .5 - Math.max(radius, Math.min(w - radius, px + .5));
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= radius) continue;
      const index = 4 * (py * w + px);
      const nx = dx / (d || 1), ny = dy / (d || 1);
      const edge = d / radius;
      const bevel = edge ** 4;
      const bend = bevel * radius * .69;
      const glint = Math.max(0, -.55 * nx - .83 * ny) ** 4;
      const rim = edge ** 16 * (55 + glint * 125);
      for (let c = 0; c < 3; c++) {
        // Disperse just the rim. Text and hit targets never enter this buffer.
        const delta = bend * (1 + (c - 1) * .05);
        const sx = clamp(px - nx * delta, w - 1), sy = clamp(py - ny * delta, h - 1);
        const value = src[4 * (sy * w + sx) + c];
        image.data[index + c] = (dark ? value * .6 : value * .82 + 44) + rim - bevel * 28;
      }
      image.data[index + 3] = (dark ? 48 : 58) + bevel * 136;
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function mountLens(nav) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  let timer;
  function render() {
    const source = document.querySelector(wallpaper);
    // Never sample private uploads or external artwork into a new layer.
    if (!source?.naturalWidth || !source.complete || !nav.isConnected ||
        new URL(source.currentSrc || source.src, location.href).origin !== location.origin ||
        (source.dataset.source && !['local', 'anime'].includes(source.dataset.source))) {
      canvas.remove();
      return;
    }
    const rect = nav.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    canvas.width = Math.min(720, Math.round(rect.width));
    canvas.height = Math.min(72, Math.round(rect.height));
    try {
      draw(canvas, source, rect, document.documentElement.dataset.xgTone === 'dark');
      if (!canvas.parentNode) nav.prepend(canvas);
    } catch { canvas.remove(); }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(render, 75);
  }
  function onLoad(event) {
    if (event.target instanceof HTMLImageElement && event.target.matches(wallpaper)) schedule();
  }
  const sourceChanges = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === 'attributes' || [...change.addedNodes, ...change.removedNodes].some(n => n instanceof HTMLImageElement)) {
        schedule();
        break;
      }
    }
  });
  sourceChanges.observe(document.documentElement, { attributes: true, attributeFilter: ['data-xg-tone'] });
  sourceChanges.observe(document.querySelector('.wallpaper-images') || document.body, { childList: true });
  document.addEventListener('load', onLoad, true);
  window.addEventListener('resize', schedule, { passive: true });
  schedule();
  return () => {
    clearTimeout(timer);
    sourceChanges.disconnect();
    document.removeEventListener('load', onLoad, true);
    window.removeEventListener('resize', schedule);
    canvas.remove();
  };
}
