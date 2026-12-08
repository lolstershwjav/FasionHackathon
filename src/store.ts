import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { del, get as idbGet, set as idbSet } from 'idb-keyval';
import type { Item, Outfit, Preferences, Selection, Slot, StylistLook, Weather } from './types';
import { DEFAULT_SELECTION, OPTIONAL_SLOTS, SEED_ITEMS, SEED_OUTFITS, WEATHER, withStarterPhotos } from './data';
import { colorName, goesWith, lightness } from './lib/color';
import { clearTryOnCache, friendlyError, requestTryOn, setLiveTryOn, SIMULATED, USE_MOCK } from './api/tryon';
import { fetchStatus, type ServerStatus } from './api/server';
import { HAS_API } from './api/base';
import { sameSelection } from './lib/stylePiece';
import { fetchLocalWeather } from './lib/weather';

export interface WearEntry {
  id: string;
  at: string;
  pieces: { id: string; name: string; previous?: string }[];
}

export interface Comparison {
  id: string;
  selection: Selection;
  url: string;
  applied: string[];
  expires: number;
}
export const PHOTO_TTL_MS = 24 * 3600e3;

interface State {
  // Persisted (this device, IndexedDB)
  items: Item[];
  outfits: Outfit[];
  scannedCount: number;
  prefs: Preferences;
  wearHistory: WearEntry[];

  // Session only
  selection: Selection;
  renderedUrl: string | null; // cleared whenever the selection changes
  rendering: boolean;
  result: Comparison | null;
  comparisons: Comparison[];
  renderStep: string | null;
  renderError: string | null;
  weather: Weather;
  status: ServerStatus;
  consent: boolean;
  consentOpen: boolean;
  compareAfterConsent: boolean;
  photoRevision: number;
  userPhoto: { blob: Blob; url: string; addedAt: number } | null;
  toast: string | null;

  init: () => Promise<void>;
  select: (slot: Slot, id: string) => void;
  setSelection: (sel: Selection) => void;
  applyLook: (look: Pick<StylistLook, 'selection' | 'outfitName'>) => void;
  shuffle: () => void;
  saveOutfit: (name?: string) => void;
  deleteOutfit: (id: string) => void;
  applyOutfit: (id: string) => void;
  logWear: () => void;
  undoWear: () => void;
  saveSelection: (selection: Selection, name?: string) => void;
  addComparison: () => void;
  removeComparison: (id: string) => void;
  updateItem: (item: Item) => void;
  recommend: () => string;
  addItem: (item: Item) => void;
  removeItem: (id: string) => void;
  addFromLink: (url: string, slot: Slot, name: string, price?: number) => void;
  learn: (item: Item | null | undefined, weight?: number) => void;
  avoidRecommendation: (item: Item, dimension: 'item' | 'style' | 'color' | 'type') => void;
  avoidAccessory: (category: string) => void;
  openConsent: () => void;
  closeConsent: () => void;
  acceptConsent: () => void;
  renderLook: (demo?: boolean, compare?: boolean) => Promise<void>;
  compareSelection: (selection: Selection, demo: boolean) => Promise<void>;
  setUserPhoto: (file: Blob | null) => void;
  deleteAllPhotos: () => void;
  showToast: (msg: string) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
let started = false;
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
let activeRender: AbortController | null = null;
function cancelRender() {
  activeRender?.abort();
  activeRender = null;
}
const emptyRender = { result: null, renderedUrl: null, rendering: false, renderError: null, renderStep: null };

// One-time upgrade from the original small prototype closet to the 95-piece demo locker.
const LEGACY_TEST_ITEM_IDS: Record<string, string> = {
  't-black': 'test-shirt-01', 't-white': 'test-shirt-02', 't-rust': 'test-shirt-03',
  't-stripe': 'test-shirt-10', 't-denim': 'test-shirt-04', 't-sequin': 'test-shirt-13',
  'b-black': 'test-pants-01', 'b-blue': 'test-pants-02', 'b-khaki': 'test-pants-03',
  'b-cargo': 'test-pants-04', 'b-plaid': 'test-pants-14',
  's-hightop': 'test-accessory-02', 's-white': 'test-accessory-01',
  's-chelsea': 'test-accessory-03', 's-loafer': 'test-accessory-04',
  'h-beanie': 'test-headwear-01', 'h-cap': 'test-headwear-02',
  'h-bucket': 'test-headwear-03', 'h-tophat': 'test-headwear-04',
  'g-tote': 'test-accessory-16', 'g-cross': 'test-accessory-17', 'g-back': 'test-accessory-18',
};
const remapLegacyId = (id: string | null) => id ? (LEGACY_TEST_ITEM_IDS[id] ?? id) : null;
const bump = (rec: Record<string, number>, key: string | undefined, w: number) =>
  key ? { ...rec, [key]: (rec[key] ?? 0) + w } : rec;

let storageWarning = false;
const idbStorage: StateStorage = {
  getItem: async (k) => {
    try {
      const raw = await idbGet<string>(k);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.state?.items) || !Array.isArray(parsed.state?.outfits)) throw new Error('Invalid saved wardrobe');
      }
      return raw ?? null;
    } catch {
      queueMicrotask(() => useStore.getState().showToast('Saved wardrobe could not be opened. Try restoring a backup.'));
      return null;
    }
  },
  setItem: (k, v) => idbSet(k, v).catch(() => {
    if (storageWarning) return;
    storageWarning = true;
    useStore.getState().showToast('Changes could not be saved on this device. Export your wardrobe from Profile.');
  }),
  removeItem: (k) => del(k),
};

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      items: SEED_ITEMS,
      outfits: SEED_OUTFITS,
      scannedCount: 95,
      prefs: { styles: {}, stores: {}, colors: {}, prices: [], avoid: [] },
      wearHistory: [],

      selection: DEFAULT_SELECTION,
      ...emptyRender,
      comparisons: [],
      weather: WEATHER,
      status: { online: false, tryon: false, ai: false },
      consent: false,
      consentOpen: false,
      compareAfterConsent: false,
      userPhoto: null,
      photoRevision: 0,
      toast: null,

      init: async () => {
        if (started) return; // StrictMode runs effects twice in dev
        started = true;
        const refresh = async () => {
          const status = await fetchStatus();
          setLiveTryOn(status.tryon);
          set({ status: { ...status, tryon: !USE_MOCK } });
        };
        void refresh();
        if (HAS_API) {
          setTimeout(() => { if (!get().status.online) void refresh(); }, 10_000);
          window.addEventListener('focus', () => { if (!get().status.online) void refresh(); });
        }
        void fetchLocalWeather().then((weather) => { if (weather) set({ weather }); });
        // Privacy: the try-on photo auto-deletes after 24 h (Clothsy also drops uploads after 24 h).
        setInterval(() => {
          const p = get().userPhoto;
          if (p && Date.now() - p.addedAt > PHOTO_TTL_MS) get().deleteAllPhotos();
          const { result, comparisons } = get();
          if (result && result.expires <= Date.now()) set({ result: null, renderedUrl: null });
          if (comparisons.some((look) => look.expires <= Date.now())) {
            set({ comparisons: comparisons.filter((look) => look.expires > Date.now()) });
          }
        }, 60e3);
      },

      select: (slot, id) => {
        const current = get().selection[slot];
        // Hats and bags can be deselected by tapping the selected card again.
        const next = OPTIONAL_SLOTS.includes(slot) && current === id ? null : id;
        get().setSelection({ ...get().selection, [slot]: next });
        if (next) get().learn(get().items.find((i) => i.id === next), 1);
      },

      setSelection: (sel) => {
        const { items, selection } = get();
        const next = { ...sel };
        for (const slot of Object.keys(next) as Slot[]) {
          if (!items.some((item) => item.id === next[slot] && item.slot === slot)) next[slot] = null;
        }
        if (sameSelection(next, selection)) return;
        cancelRender();
        set({ selection: next, ...emptyRender, consentOpen: false, compareAfterConsent: false });
      },

      applyLook: (look) => {
        const cur = get().selection;
        const s = look.selection;
        get().setSelection({
          top: s.top ?? cur.top,
          bottom: s.bottom ?? cur.bottom,
          shoes: s.shoes ?? cur.shoes,
          hat: s.hat,
          bag: s.bag,
        });
      },

      shuffle: () => {
        const { items, selection } = get();
        const owned = items.filter((i) => i.owned);
        // Colour-aware shuffle: pick a top, then a bottom that goes with it, then shoes that go with the bottom.
        const top = pick(owned.filter((i) => i.slot === 'top'));
        const bottoms = owned.filter((i) => i.slot === 'bottom');
        const matchingBottoms = bottoms.filter((bottom) => top && goesWith(top, bottom));
        const bottom = pick(matchingBottoms.length ? matchingBottoms : bottoms);
        const shoes = owned.filter((item) => item.slot === 'shoes');
        const matchingShoes = shoes.filter((shoe) => bottom && goesWith(bottom, shoe));
        const shoe = pick(matchingShoes.length ? matchingShoes : shoes);
        const next = { ...selection, top: top?.id ?? null, bottom: bottom?.id ?? null, shoes: shoe?.id ?? null };
        get().setSelection(next);
      },

      saveOutfit: (name) => get().saveSelection(get().selection, name),

      saveSelection: (selection, name) => {
        const { outfits, items } = get();
        if (!Object.values(selection).some(Boolean)) return get().showToast('Choose a garment to save an outfit.');
        if ((Object.keys(selection) as Slot[]).some((slot) => selection[slot] && !items.some((item) =>
          item.id === selection[slot] && item.slot === slot))) return get().showToast('A garment in this outfit was removed or moved.');

        const n = name?.trim() || `Outfit ${outfits.length + 1}`;
        set({ outfits: [...outfits, { id: crypto.randomUUID(), name: n, selection: { ...selection } }] });
        Object.values(selection).forEach((id) => id && get().learn(items.find((i) => i.id === id), 3));
        get().showToast(`Saved "${n}"`);
      },

      deleteOutfit: (id) => set({ outfits: get().outfits.filter((o) => o.id !== id) }),

      applyOutfit: (id) => {
        const o = get().outfits.find((x) => x.id === id);
        if (!o) return;
        get().setSelection({ ...o.selection });
        get().showToast(`Wearing "${o.name}"`);
      },

      logWear: () => {
        const { items, selection, wearHistory } = get();
        const now = new Date();
        const chosen = items.filter((item) => item.owned && Object.values(selection).includes(item.id));
        const alreadyLogged = new Set(wearHistory.filter((entry) => new Date(entry.at).toDateString() === now.toDateString())
          .flatMap((entry) => entry.pieces.map((piece) => piece.id)));
        const pieces = chosen.filter((item) => !alreadyLogged.has(item.id))
          .map((item) => ({ id: item.id, name: item.name, previous: item.lastWorn }));
        if (!pieces.length) return get().showToast(chosen.length ? 'These pieces are already logged today.' : 'Choose an owned piece to log a wear.');
        const at = now.toISOString();
        const ids = new Set(pieces.map((piece) => piece.id));
        set({
          items: items.map((item) => ids.has(item.id) ? { ...item, wears: item.wears + 1, lastWorn: at } : item),
          wearHistory: [{ id: crypto.randomUUID(), at, pieces }, ...wearHistory],
        });
        get().showToast('Wear logged. Undo is available in Statistics.');
      },

      undoWear: () => {
        const { items, wearHistory } = get();
        const [entry, ...remaining] = wearHistory;
        if (!entry) return;
        const affected = new Map(entry.pieces.map((piece) => [piece.id, piece]));
        set({
          items: items.map((item) => {
            const piece = affected.get(item.id);
            return piece ? { ...item, wears: Math.max(0, item.wears - 1), lastWorn: piece.previous } : item;
          }),
          wearHistory: remaining,
        });
        get().showToast('Last wear log undone.');
      },

      recommend: () => {
        const { items, weather, selection } = get();
        const owned = items.filter((i) => i.owned);
        const coldOrWet = weather.condition === 'rain' || weather.condition === 'snow' || weather.tempF < 55;
        const hot = weather.tempF > 78;
        const warmthTarget = coldOrWet ? 2 : hot ? 0 : 1;
        const score = (i: Item) =>
          (coldOrWet ? 1 - lightness(i.color) : lightness(i.color)) +
          (i.warmth !== undefined ? 1 - Math.abs(i.warmth - warmthTarget) * 0.4 : 0) +
          i.wears / 100 -
          i.rarity * 0.3;
        const best = (slot: Slot, anchor?: Item) =>
          owned
            .filter((i) => i.slot === slot)
            .sort((a, b) => score(b) + (anchor && goesWith(anchor, b) ? 0.5 : 0) - score(a) - (anchor && goesWith(anchor, a) ? 0.5 : 0))[0];

        const top = best('top');
        const bottom = best('bottom', top);
        const shoes = best('shoes', bottom);
        const hat = coldOrWet ? (owned.find((i) => i.id === 'h-beanie') ?? best('hat')) : null;
        get().setSelection({ top: top?.id ?? null, bottom: bottom?.id ?? null, shoes: shoes?.id ?? null, hat: hat?.id ?? null, bag: selection.bag });

        const names = [top, bottom, shoes, hat].flatMap((item) => item ? [item.name] : []);
        return names.length
          ? `Picked for ${weather.tempF}°F, ${weather.note}: ${names.join(', ')}.`
          : 'Add a piece through Scan to get outfit recommendations.';
      },

      addItem: (item) => {
        set({ items: [...get().items, item], scannedCount: get().scannedCount + 1 });
        get().showToast(`${item.name} added to your Locker`);
      },

      updateItem: (item) => {
        const { items, outfits, selection } = get();
        const previous = items.find((entry) => entry.id === item.id && entry.owned);
        if (!previous) return;
        const moved = previous.slot !== item.slot;
        const update = (look: Selection) => moved && look[previous.slot] === item.id ? { ...look, [previous.slot]: null } : look;
        set({ items: items.map((entry) => entry.id === item.id ? item : entry), outfits: outfits.map((outfit) => ({ ...outfit, selection: update(outfit.selection) })) });
        if (Object.values(selection).includes(item.id)) {
          cancelRender();
          set({ selection: update(selection), ...emptyRender });
        }
      },

      removeItem: (id) => {
        const sel = { ...get().selection };
        for (const k of Object.keys(sel) as Slot[]) if (sel[k] === id) sel[k] = null;
        set({ items: get().items.filter((i) => i.id !== id), outfits: get().outfits.filter((o) => !Object.values(o.selection).includes(id)) });
        get().setSelection(sel);
      },

      addFromLink: (url, slot, name, price) => {
        const item: Item = {
          id: `link-${Date.now()}`,
          name: name || 'Linked item',
          slot,
          imageUrl: url,
          color: '#9a9a9a',
          rarity: 0,
          wears: 0,
          owned: false,
          price,
          store: (() => {
            try {
              return new URL(url).hostname.replace(/^www\./, '');
            } catch {
              return 'Web';
            }
          })(),
          style: 'any',
        };
        set({ items: [...get().items, item] });
        get().setSelection({ ...get().selection, [slot]: item.id });
        get().showToast('Added. Tap "Try this look" to see it on you.');
      },

      learn: (item, weight = 1) => {
        if (!item) return;
        const p = get().prefs;
        set({
          prefs: {
            styles: bump(p.styles, item.style !== 'any' ? item.style : undefined, weight),
            stores: bump(p.stores, item.store, weight),
            colors: bump(p.colors, item.colorName ?? colorName(item.color), weight),
            prices: !item.owned && item.price ? [...p.prices, item.price].slice(-20) : p.prices,
            avoid: p.avoid ?? [],
          },
        });
      },

      avoidRecommendation: (item, dimension) => {
        const value = dimension === 'item' ? 'item:' + item.id
          : dimension === 'style' ? (item.style && item.style !== 'any' ? 'style:' + item.style.toLowerCase() : null)
          : dimension === 'color' ? 'color:' + String(item.colorName ?? item.color).toLowerCase()
          : 'type:' + item.slot;
        if (!value) return get().showToast('This item has no saved style tag to avoid yet.');
        const avoid = Array.from(new Set([...(get().prefs.avoid ?? []), value]));
        set({ prefs: { ...get().prefs, avoid } });
        const labels = { item: 'this item', style: 'this style', color: 'this color', type: 'this clothing type' };
        get().showToast('I’ll avoid recommending ' + labels[dimension] + '.');
      },

      avoidAccessory: (category) => {
        const token = 'accessory:' + category.trim().toLowerCase();
        if (!category.trim()) return;
        const avoid = Array.from(new Set([...(get().prefs.avoid ?? []), token]));
        set({ prefs: { ...get().prefs, avoid } });
        get().showToast('I’ll avoid ' + category + ' recommendations.');
      },

      openConsent: () => set({ consentOpen: true }),
      closeConsent: () => set({ consentOpen: false, compareAfterConsent: false }),
      acceptConsent: () => {
        const { compareAfterConsent } = get();
        set({ consent: true, consentOpen: false, compareAfterConsent: false });
        void get().renderLook(false, compareAfterConsent);
      },

      addComparison: () => {
        const { result } = get();
        const comparisons = get().comparisons.filter((look) => look.expires > Date.now());
        if (!result || result.expires <= Date.now() || comparisons.some((look) => look.id === result.id)) return;
        if (comparisons.length >= 3) return get().showToast('Remove a comparison look before adding another.');
        set({ comparisons: [...comparisons, result] });
      },

      removeComparison: (id) => set({ comparisons: get().comparisons.filter((look) => look.id !== id) }),

      compareSelection: async (selection, demo) => {
        const { rendering } = get();
        if (rendering) return;
        const comparisons = get().comparisons.filter((look) => look.expires > Date.now());
        if (comparisons.some((look) => sameSelection(look.selection, selection) && (demo || look.url !== SIMULATED))) return;
        if (comparisons.length >= 3) return get().showToast('Remove a comparison look before adding another.');
        get().setSelection(selection);
        if (!sameSelection(get().selection, selection)) return get().showToast('A garment in this look was removed or moved.');
        await get().renderLook(demo, true);
      },

      renderLook: async (demo = USE_MOCK, compare = false) => {
        const { consent, selection, items, userPhoto, rendering } = get();
        if (rendering) return;
        if (!demo && !userPhoto) return set({ renderError: 'Add a personal photo to generate a Clothsy try-on.' });
        if (!demo && !consent) return set({ consentOpen: true, compareAfterConsent: compare });
        const garments = (['top', 'bottom'] as const).flatMap((slot) => {
          const item = items.find((entry) => entry.id === selection[slot] && entry.slot === slot);
          return item ? [{ id: item.id, imageUrl: item.imageUrl, title: item.name }] : [];
        });
        const controller = new AbortController();
        activeRender = controller;
        set({ ...emptyRender, rendering: true });
        try {
          const render = await requestTryOn({ photo: userPhoto?.blob ?? null, garments }, controller.signal,
            (renderStep) => { if (!controller.signal.aborted) set({ renderStep }); }, demo);
          if (controller.signal.aborted) return;
          const result = { ...render, selection: { ...selection }, id: crypto.randomUUID() };
          set({ renderedUrl: result.url, result });
          if (compare) {
            if (!demo) set({ comparisons: get().comparisons.filter((look) =>
              look.url !== SIMULATED || !sameSelection(look.selection, result.selection)) });
            get().addComparison();
          }
          garments.forEach((garment) => get().learn(items.find((item) => item.id === garment.id), 2));
          if (render.cached) get().showToast('Reused your session render. No new credits used.');
        } catch (error) {
          if (!controller.signal.aborted) set({ renderError: friendlyError(error) });
        } finally {
          if (activeRender === controller) {
            activeRender = null;
            set({ rendering: false, renderStep: null });
          }
        }
      },

      setUserPhoto: (file) => {
        const prev = get().userPhoto;
        cancelRender();
        clearTryOnCache();
        if (prev) URL.revokeObjectURL(prev.url);
        set({
          photoRevision: get().photoRevision + 1,
          userPhoto: file ? { blob: file, url: URL.createObjectURL(file), addedAt: Date.now() } : null,
          ...emptyRender, comparisons: [], consent: false, consentOpen: false, compareAfterConsent: false,
        });
      },

      deleteAllPhotos: () => {
        get().setUserPhoto(null);
        get().showToast('Cleared photos and renders from this tab.');
      },

      showToast: (msg) => {
        clearTimeout(toastTimer);
        set({ toast: msg });
        toastTimer = setTimeout(() => set({ toast: null }), 2600);
      },
    }),
    {
      name: 'fitlocker',
      version: 1,
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const hasLegacyLocker = state.items.some((item) => Object.prototype.hasOwnProperty.call(LEGACY_TEST_ITEM_IDS, item.id));
        if (hasLegacyLocker) {
          const currentSeedIds = new Set(SEED_ITEMS.map((item) => item.id));
          const customItems = state.items.filter((item) =>
            !Object.prototype.hasOwnProperty.call(LEGACY_TEST_ITEM_IDS, item.id) && !currentSeedIds.has(item.id));
          const outfits = state.outfits
            .filter((outfit) => !['o-rainy', 'o-brunch'].includes(outfit.id))
            .map((outfit) => ({
              ...outfit,
              selection: Object.fromEntries(
                Object.entries(outfit.selection).map(([slot, id]) => [slot, remapLegacyId(id)]),
              ) as Selection,
            }));
          const wearHistory = state.wearHistory.map((entry) => ({
            ...entry,
            pieces: entry.pieces.map((piece) => ({
              ...piece,
              id: remapLegacyId(piece.id) ?? piece.id,
            })),
          }));
          useStore.setState({
            items: [...SEED_ITEMS, ...customItems],
            outfits: [...SEED_OUTFITS, ...outfits],
            wearHistory,
            scannedCount: Math.max(state.scannedCount, 95),
          });
          state.setSelection({
            top: remapLegacyId(state.selection.top),
            bottom: remapLegacyId(state.selection.bottom),
            shoes: remapLegacyId(state.selection.shoes),
            hat: remapLegacyId(state.selection.hat),
            bag: remapLegacyId(state.selection.bag),
          });
          useStore.getState().showToast('Your test locker now has 95 sample pieces.');
          return;
        }
        const items = withStarterPhotos(state.items);
        if (items.some((item, index) => item !== state.items[index])) useStore.setState({ items });
        state.setSelection(state.selection);
      },
      storage: createJSONStorage(() => idbStorage),
      // Photos and renders are never persisted: a reload deletes them.
      partialize: (s) => ({ items: s.items, outfits: s.outfits, scannedCount: s.scannedCount, prefs: s.prefs, wearHistory: s.wearHistory }),
    },
  ),
);

export const useItem = (id: string | null) => useStore((s) => (id ? (s.items.find((i) => i.id === id) ?? null) : null));

/** Top learned preferences, for "because you like…" copy. */
export function topPrefs(p: Preferences) {
  const top = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1])[0]?.[0];
  const avg = p.prices.length ? p.prices.reduce((a, v) => a + v, 0) / p.prices.length : undefined;
  return { style: top(p.styles), store: top(p.stores), color: top(p.colors), avgPrice: avg };
}
