import { illustrationCandidates, recentKey, lastKey } from "./api.js";

function read(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function credit(photo) {
  let link = document.querySelector("[data-xigua-credit]");
  if (!link && !document.querySelector("#root")) {
    link = document.createElement("a");
    link.className = "xigua-art-credit";
    const holder = document.createElement("div");
    holder.className = "xigua-credit-row";
    holder.append(link);
    document.body.append(holder);
  }
  if (!link) return;
  link.textContent = `壁纸 · ${photo.author}`;
  link.title = `${photo.title} · ${photo.license}`;
  link.href = new URL(`credits.html#${photo.key}`, import.meta.url).href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.hidden = false;
}

async function paint() {
  const root = document.documentElement;
  if (root.dataset.xiguaWallpaper || root.dataset.platform === "android") return;
  if (matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)").matches) return;
  const mode = root.dataset.theme;
  const dark = mode === "dark" || (mode !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const portrait = matchMedia("(orientation: portrait)").matches;
  const current = read(lastKey, null);
  let recent = [];
  try {
    const ids = JSON.parse(read(recentKey, "[]"));
    if (Array.isArray(ids)) recent = ids.slice(0, 10);
  } catch { /* A damaged preference must not suppress the artwork. */ }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  const { signal } = controller;
  try {
    const choices = await illustrationCandidates(import.meta.url, { current, recent, portrait, dark }, signal);
    for (const photo of choices.slice(0, 3)) {
      if (signal.aborted) return;
      const image = new Image();
      image.className = "xigua-wallpaper";
      image.alt = "";
      image.decoding = "async";
      image.fetchPriority = "low";
      image.style.objectPosition = photo.position;
      image.src = photo.url;
      try { await image.decode(); } catch { continue; }
      if (signal.aborted || root.dataset.xiguaWallpaper) return;
      root.dataset.xiguaWallpaper = photo.key;
      document.body.prepend(image);
      credit(photo);
      for (const scope of ["localStorage", "sessionStorage"]) {
        try {
          window[scope].setItem(lastKey, photo.id);
          window[scope].setItem(recentKey, JSON.stringify([photo.id, ...recent.filter(id => id !== photo.id)].slice(0, 10)));
        } catch { /* Private tabs may not allow storage. */ }
      }
      return;
    }
  } finally { clearTimeout(timer); }
}

// One draw per document. Interactions, resizing and bfcache restores never redraw.
void paint().catch(() => { /* Keep the page’s local backdrop on timeout or bad JSON. */ });
