/**
 * Keeps the wardrobe, outfits and preferences in the backend database, so they survive
 * reloads, cleared browser storage and (with the same session) other devices.
 *
 * Runs only when the backend is reachable; otherwise the app keeps working from IndexedDB.
 * On start: get or create a session, load the catalogue, then either push this device's
 * data (empty account) or adopt the server's. After that, local changes are sent as
 * small per-item updates, debounced.
 */
import type { CatalogFreshness, Item, Outfit, Preferences, StyleCredits } from './types';
import { api, ApiError, productToItem } from './api/backend';
import { getToken, setToken } from './api/base';

export interface SyncedData {
  items: Item[];
  outfits: Outfit[];
  prefs: Preferences;
}

interface StoreLike {
  getState: () => SyncedData & {
    replaceData: (d: Partial<SyncedData> & { catalog?: CatalogFreshness; credits?: StyleCredits }) => void;
  };
  subscribe: (listener: (state: SyncedData, prev: SyncedData) => void) => () => void;
}

/** Items that belong to the user (their closet + things they added from a link), not the shared catalogue. */
export const isWardrobeItem = (i: Item) => i.owned || i.id.startsWith('link-');

const snapshot = {
  items: new Map<string, string>(),
  outfits: new Map<string, string>(),
  prefs: '',
};

function remember(d: SyncedData) {
  snapshot.items = new Map(d.items.filter(isWardrobeItem).map((i) => [i.id, JSON.stringify(i)]));
  snapshot.outfits = new Map(d.outfits.map((o) => [o.id, JSON.stringify(o)]));
  snapshot.prefs = JSON.stringify(d.prefs);
}

async function ensureSession() {
  if (!getToken()) setToken((await api.createSession()).token);
  try {
    return await api.getState();
  } catch (e) {
    // Token unknown to this server (new database, or the user deleted their data): start over.
    if (e instanceof ApiError && e.status === 401) {
      setToken((await api.createSession()).token);
      return api.getState();
    }
    throw e;
  }
}

let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | null = null;

export async function startSync(store: StoreLike) {
  if (started) return;
  started = true;

  const [remoteResult, catalogResult] = await Promise.allSettled([ensureSession(), api.catalog({ limit: 500 })]);
  const local = store.getState();

  if (catalogResult.status === 'fulfilled') {
    const catalog = catalogResult.value.items.map(productToItem);
    const ids = new Set(catalog.map((i) => i.id));
    // Swap the built-in demo shop for the backend catalogue; keep the user's own items.
    store.getState().replaceData({
      items: [...store.getState().items.filter((i) => isWardrobeItem(i) && !ids.has(i.id)), ...catalog],
      catalog: catalogResult.value.freshness,
    });
  }

  if (remoteResult.status === 'rejected') {
    started = false;
    console.warn('Sync unavailable:', remoteResult.reason);
    return;
  }
  let remote = remoteResult.value;
  if (!remote.items.length && !remote.outfits.length) {
    // New account: upload what this device has.
    remote = await api.putState({ items: local.items.filter(isWardrobeItem), outfits: local.outfits, preferences: local.prefs });
  }
  const shop = store.getState().items.filter((i) => !isWardrobeItem(i));
  store.getState().replaceData({ items: [...remote.items, ...shop], outfits: remote.outfits, prefs: remote.preferences, credits: remote.credits.style });
  remember(store.getState());

  store.subscribe((s, prev) => {
    if (s.items !== prev.items || s.outfits !== prev.outfits || s.prefs !== prev.prefs) {
      clearTimeout(timer);
      timer = setTimeout(() => void flush(store), 700);
    }
  });
  addEventListener('pagehide', () => void flush(store));
}

async function flush(store: StoreLike) {
  if (flushing) {
    await flushing;
    return flush(store);
  }
  flushing = (async () => {
    const s = store.getState();
    const jobs: Promise<unknown>[] = [];
    const diff = <T extends { id: string }>(
      list: T[],
      seen: Map<string, string>,
      put: (x: T) => Promise<unknown>,
      del: (id: string) => Promise<unknown>,
    ) => {
      const next = new Map(list.map((x) => [x.id, JSON.stringify(x)]));
      for (const [id, json] of next) {
        if (seen.get(id) !== json) jobs.push(put(list.find((x) => x.id === id)!).then(() => seen.set(id, json)));
      }
      for (const id of seen.keys()) {
        if (!next.has(id)) {
          jobs.push(
            del(id)
              .catch((e) => {
                if (!(e instanceof ApiError && e.status === 404)) throw e;
              })
              .then(() => seen.delete(id)),
          );
        }
      }
    };
    diff(s.items.filter(isWardrobeItem), snapshot.items, api.putItem, api.deleteItem);
    diff(s.outfits, snapshot.outfits, api.putOutfit, api.deleteOutfit);
    const prefs = JSON.stringify(s.prefs);
    if (prefs !== snapshot.prefs) jobs.push(api.putPreferences(s.prefs).then(() => (snapshot.prefs = prefs)));
    const failed = (await Promise.allSettled(jobs)).filter((r) => r.status === 'rejected');
    // Anything that failed stays "unsynced" in the snapshot and is retried on the next change.
    if (failed.length) console.warn(`Sync: ${failed.length} change(s) not saved yet`, (failed[0] as PromiseRejectedResult).reason);
  })();
  try {
    await flushing;
  } finally {
    flushing = null;
  }
}
