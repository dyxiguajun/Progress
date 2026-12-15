// Selection is shared by the Vue cover and the three standalone clients.
// Entries are snapshots of the public APIs, never user-supplied image URLs.
const fileKey = /^[a-z0-9-]{2,40}$/;
const contentId = /^[0-9a-f]{64}$/;
const sources = new Set(["https://commons.wikimedia.org", "https://krita.org"]);
export const recentKey = "xigua-recent-public-wallpapers";
export const lastKey = "xigua-last-public-wallpaper";

export function orderedScenes(items, { portrait, dark, current, recent = [], choice }, random = Math.random) {
  if (!Array.isArray(items)) return [];
  const pool = items.filter(item => {
    if (!item || !fileKey.test(item.key) || !contentId.test(item.id) || item.id === current) return false;
    if (item.width < item.height && !portrait) return false;
    try {
      return sources.has(new URL(item.work).origin) && ["CC BY 4.0", "CC BY-SA 4.0"].includes(item.license)
        && Math.min(item.width, item.height) >= 1080 && Math.max(item.width, item.height) >= 1920;
    } catch { return false; }
  });
  // Prefer another work over another crop of the same scene. Preserve a random
  // tie break, even if a CDN serves an older recommendation from the API.
  const rank = item => {
    const age = recent.indexOf(item.id);
    const dim = dark && item.brightness > 112;
    return (dim ? 40 : 0) + (age < 0 ? 0 : 20 - Math.min(age, 10))
      + (portrait && item.height > item.width ? -1 : 0) + (item.key === choice ? -1 : random());
  };
  return pool.map(item => ({ item, rank: rank(item) })).sort((a, b) => a.rank - b.rank).map(({ item }) => item);
}

export async function illustrationCandidates(base, options, signal) {
  const response = await fetch(new URL("catalogue.json", base), {
    cache: "no-cache", credentials: "omit", referrerPolicy: "no-referrer", signal,
  });
  if (!response.ok) return [];
  const { items } = await response.json();
  const choice = response.headers.get("X-XiGua-Wallpaper");
  return orderedScenes(items, { ...options, choice }).map(item => ({
    ...item, pool: "anime", source: item.work, sensitive: false,
    url: new URL(`${item.key}.webp`, base).href,
    position: `${item.focus ?? 50}% center`,
  }));
}
