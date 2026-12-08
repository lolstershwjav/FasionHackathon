/**
 * Saved try-on renders, kept on this device (IndexedDB) so the same photo + garments never costs a
 * second Clothsy credit, even after a reload or after the provider's result link has expired.
 *
 * Key: a chain of content digests (person photo, then each garment in order), so a top-only stage is
 * also reusable as the starting point for any bottom.
 * Entries expire after RENDER_TTL_MS and are wiped by "Delete my photos".
 */
import { createStore, del, entries, get, set, clear } from 'idb-keyval';

export const RENDER_TTL_MS = 7 * 24 * 3600e3;
const MAX_ENTRIES = 60;

export interface SavedRender {
  blob: Blob;
  savedAt: number;
  applied: string[];
}

let store: ReturnType<typeof createStore> | null = null;
const db = () => (store ??= createStore('fitlocker-renders', 'renders'));
const objectUrls = new Map<string, string>();

export async function loadRender(key: string): Promise<SavedRender | null> {
  try {
    const hit = await get<SavedRender>(key, db());
    if (!hit) return null;
    if (Date.now() - hit.savedAt > RENDER_TTL_MS) {
      void del(key, db());
      return null;
    }
    return hit;
  } catch {
    return null; // private mode / storage blocked: behave as a miss
  }
}

export async function saveRender(key: string, render: SavedRender) {
  try {
    await set(key, render, db());
    const all = await entries<string, SavedRender>(db());
    const stale = all
      .filter(([, value]) => Date.now() - value.savedAt > RENDER_TTL_MS)
      .concat(all.sort((a, b) => b[1].savedAt - a[1].savedAt).slice(MAX_ENTRIES));
    for (const [k] of stale) await del(k, db());
  } catch {
    // Quota or private mode: the render still shows, it just isn't kept.
  }
}

/** One stable object URL per saved render, so re-showing it doesn't leak blobs. */
export function renderUrl(key: string, blob: Blob) {
  let url = objectUrls.get(key);
  if (!url) {
    url = URL.createObjectURL(blob);
    objectUrls.set(key, url);
  }
  return url;
}

export async function clearRenders() {
  for (const url of objectUrls.values()) URL.revokeObjectURL(url);
  objectUrls.clear();
  try { await clear(db()); } catch { /* nothing stored */ }
}
