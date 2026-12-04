import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { del, get as idbGet, set as idbSet } from 'idb-keyval';
import type { CatalogFreshness, Item, Outfit, Preferences, Selection, Slot, StyleCredits, StylistLook, Weather } from './types';
import { DEFAULT_SELECTION, OPTIONAL_SLOTS, REQUIRED_SLOTS, SEED_ITEMS, SEED_OUTFITS, WEATHER } from './data';
import { colorName, goesWith, lightness } from './lib/color';
import { friendlyError, requestTryOn, setLiveTryOn } from './api/tryon';
import { fetchStatus, type ServerStatus } from './api/server';
import { fetchLocalWeather } from './lib/weather';
import { api, type FeedbackKind } from './api/backend';
import { startSync, type SyncedData } from './sync';

export const FREE_STYLES_PER_DAY = 10;
export const PHOTO_TTL_MS = 24 * 3600e3;

interface State {
  // Persisted (this device, IndexedDB)
  items: Item[];
  outfits: Outfit[];
  scannedCount: number;
  prefs: Preferences;
  styleUses: { day: string; used: number; bonus: number };

  // Session only
  selection: Selection;
  renderedUrl: string | null; // cleared whenever the selection changes
  rendering: boolean;
  renderStep: string | null;
  renderError: string | null;
  weather: Weather;
  status: ServerStatus;
  consent: boolean;
  consentOpen: boolean;
  userPhoto: { blob: Blob; url: string; addedAt: number } | null;
  toast: string | null;
  catalog: CatalogFreshness | null; // null = built-in demo shop (no backend)

  init: () => Promise<void>;
  /** Adopt data loaded from the backend; fixes the current selection if it points at removed items. */
  replaceData: (d: Partial<SyncedData> & { catalog?: CatalogFreshness; credits?: StyleCredits }) => void;
  setStyleCredits: (c: StyleCredits) => void;
  select: (slot: Slot, id: string) => void;
  setSelection: (sel: Selection) => void;
  applyLook: (look: Pick<StylistLook, 'selection' | 'outfitName'>) => void;
  shuffle: () => void;
  saveOutfit: (name?: string) => void;
  deleteOutfit: (id: string) => void;
  applyOutfit: (id: string) => void;
  logWear: () => void;
  recommend: () => string;
  addItem: (item: Item) => void;
  removeItem: (id: string) => void;
  addFromLink: (url: string, slot: Slot, name: string, price?: number) => void;
  learn: (item: Item | null | undefined, weight?: number, kind?: FeedbackKind) => void;
  styleCreditsLeft: () => number;
  useStyleCredit: () => boolean;
  unlockStyles: () => void;
  openConsent: () => void;
  closeConsent: () => void;
  acceptConsent: () => void;
  renderLook: () => Promise<void>;
  setUserPhoto: (file: Blob | null) => void;
  deleteAllPhotos: () => void;
  showToast: (msg: string) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
let started = false;
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
const today = () => new Date().toISOString().slice(0, 10);
const bump = (rec: Record<string, number>, key: string | undefined, w: number) =>
  key ? { ...rec, [key]: (rec[key] ?? 0) + w } : rec;

const idbStorage: StateStorage = {
  getItem: async (k) => (await idbGet<string>(k)) ?? null,
  setItem: (k, v) => idbSet(k, v),
  removeItem: (k) => del(k),
};

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      items: SEED_ITEMS,
      outfits: SEED_OUTFITS,
      scannedCount: 4,
      prefs: { styles: {}, stores: {}, colors: {}, prices: [] },
      styleUses: { day: today(), used: 0, bonus: 0 },

      selection: DEFAULT_SELECTION,
      renderedUrl: null,
      rendering: false,
      renderStep: null,
      renderError: null,
      weather: WEATHER,
      status: { online: false, tryon: false, ai: false },
      consent: false,
      consentOpen: false,
      userPhoto: null,
      toast: null,
      catalog: null,

      init: async () => {
        if (started) return; // StrictMode runs effects twice in dev
        started = true;
        const status = await fetchStatus();
        setLiveTryOn(status.tryon);
        set({ status });
        // Backend up: keep wardrobe/outfits/preferences in its database and use its catalogue.
        if (status.online) void startSync(useStore).catch((e) => console.warn('Sync failed to start', e));
        const w = await fetchLocalWeather();
        if (w) set({ weather: w });
        // Privacy: the try-on photo auto-deletes after 24 h (Clothsy also drops uploads after 24 h).
        setInterval(() => {
          const p = get().userPhoto;
          if (p && Date.now() - p.addedAt > PHOTO_TTL_MS) get().deleteAllPhotos();
        }, 60e3);
      },

      replaceData: (d) => {
        const next: Partial<State> = {};
        if (d.items) next.items = d.items;
        if (d.outfits) next.outfits = d.outfits;
        if (d.prefs) next.prefs = d.prefs;
        if (d.catalog) next.catalog = d.catalog;
        if (d.credits) next.styleUses = { day: d.credits.day, used: d.credits.used, bonus: d.credits.bonus };
        set(next);
        const { items, selection } = get();
        const has = new Set(items.map((i) => i.id));
        const fixed = { ...selection };
        let changed = false;
        for (const slot of Object.keys(fixed) as Slot[]) {
          const id = fixed[slot];
          if (!id || has.has(id)) continue;
          changed = true;
          const fallback = has.has(DEFAULT_SELECTION[slot] ?? '') ? DEFAULT_SELECTION[slot] : (items.find((i) => i.owned && i.slot === slot)?.id ?? null);
          fixed[slot] = OPTIONAL_SLOTS.includes(slot) ? null : fallback;
        }
        if (changed) get().setSelection(fixed);
      },

      setStyleCredits: (c) => set({ styleUses: { day: c.day, used: c.used, bonus: c.bonus } }),

      select: (slot, id) => {
        const current = get().selection[slot];
        // Hats and bags can be deselected by tapping the selected card again.
        const next = OPTIONAL_SLOTS.includes(slot) && current === id ? null : id;
        get().setSelection({ ...get().selection, [slot]: next });
        if (next) get().learn(get().items.find((i) => i.id === next), 1);
      },

      setSelection: (sel) => set({ selection: sel, renderedUrl: null, renderError: null }),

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
        const bottom = pick(bottoms.filter((b) => goesWith(top, b)).length ? bottoms.filter((b) => goesWith(top, b)) : bottoms);
        const shoes = owned.filter((i) => i.slot === 'shoes');
        const shoe = pick(shoes.filter((s) => goesWith(bottom, s)).length ? shoes.filter((s) => goesWith(bottom, s)) : shoes);
        const next = { ...selection, top: top.id, bottom: bottom.id, shoes: shoe.id };
        for (const slot of REQUIRED_SLOTS) if (!next[slot]) next[slot] = pick(owned.filter((i) => i.slot === slot)).id;
        get().setSelection(next);
      },

      saveOutfit: (name) => {
        const { outfits, selection, items } = get();
        const n = name?.trim() || `Outfit ${outfits.length + 1}`;
        set({ outfits: [...outfits, { id: `o-${Date.now()}`, name: n, selection: { ...selection } }] });
        Object.values(selection).forEach((id) => id && get().learn(items.find((i) => i.id === id), 3, 'save'));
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
        const { items, selection } = get();
        const now = new Date().toISOString();
        const chosen = new Set(Object.values(selection).filter(Boolean));
        set({ items: items.map((i) => (i.owned && chosen.has(i.id) ? { ...i, wears: i.wears + 1, lastWorn: now } : i)) });
        if (get().status.online) chosen.forEach((id) => id && void api.feedback(id, 'wear', 1).catch(() => {}));
        get().showToast('Logged today\'s wear. Cost per wear just went down.');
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
        get().setSelection({ top: top.id, bottom: bottom.id, shoes: shoes.id, hat: hat?.id ?? null, bag: selection.bag });

        const names = [top, bottom, shoes].map((i) => i.name.toLowerCase());
        const list = hat ? `${names.join(', ')} and a ${hat.name.toLowerCase()}` : `${names[0]}, ${names[1]} and ${names[2]}`;
        return `Picked for ${weather.tempF}°F, ${weather.note}: ${list}.`;
      },

      addItem: (item) => {
        set({ items: [...get().items, item], scannedCount: get().scannedCount + 1 });
        get().showToast(`${item.name} added to your Locker`);
      },

      removeItem: (id) => {
        const sel = { ...get().selection };
        for (const k of Object.keys(sel) as Slot[]) if (sel[k] === id) sel[k] = OPTIONAL_SLOTS.includes(k) ? null : DEFAULT_SELECTION[k];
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

      learn: (item, weight = 1, kind) => {
        if (!item) return;
        if (get().status.online) {
          const k: FeedbackKind = kind ?? (weight >= 3 ? 'save' : weight >= 2 ? 'render' : 'tap');
          void api.feedback(item.id, k, weight).catch(() => {});
        }
        const p = get().prefs;
        set({
          prefs: {
            styles: bump(p.styles, item.style !== 'any' ? item.style : undefined, weight),
            stores: bump(p.stores, item.store, weight),
            colors: bump(p.colors, item.colorName ?? colorName(item.color), weight),
            prices: !item.owned && item.price ? [...p.prices, item.price].slice(-20) : p.prices,
          },
        });
      },

      styleCreditsLeft: () => {
        const u = get().styleUses;
        return u.day === today() ? FREE_STYLES_PER_DAY + u.bonus - u.used : FREE_STYLES_PER_DAY;
      },
      useStyleCredit: () => {
        if (get().styleCreditsLeft() <= 0) return false;
        const u = get().styleUses;
        set({ styleUses: u.day === today() ? { ...u, used: u.used + 1 } : { day: today(), used: 1, bonus: 0 } });
        return true;
      },
      unlockStyles: () => {
        if (get().status.online) {
          // Simulated pay-per-suggestion, counted on the server. No payment is taken.
          void api
            .unlockCredits()
            .then((r) => {
              get().setStyleCredits(r.style);
              get().showToast('Demo checkout: 10 more styling sessions unlocked (no charge)');
            })
            .catch(() => get().showToast("Couldn't unlock right now. Try again."));
          return;
        }
        const u = get().styleUses;
        set({ styleUses: { ...u, day: today(), bonus: u.bonus + 10 } });
        get().showToast('Demo checkout: 10 more styling sessions unlocked (no charge)');
      },

      openConsent: () => set({ consentOpen: true }),
      closeConsent: () => set({ consentOpen: false }),
      acceptConsent: () => {
        set({ consent: true, consentOpen: false });
        void get().renderLook();
      },

      renderLook: async () => {
        const { consent, selection, items, userPhoto } = get();
        if (!consent) {
          set({ consentOpen: true });
          return;
        }
        const snapshot = JSON.stringify(selection);
        // The API takes one garment per call, so we chain: top on your photo, then
        // the bottom on that result. Shoes/hats/bags stay in the instant preview.
        const garments = (['top', 'bottom'] as const)
          .map((slot) => items.find((i) => i.id === selection[slot]))
          .filter((i): i is Item => !!i)
          .map((i) => ({ id: i.id, imageUrl: i.imageUrl, title: i.name }));
        set({ rendering: true, renderError: null, renderStep: null });
        try {
          const res = await requestTryOn({ photo: userPhoto?.blob ?? null, garments }, (done, total) =>
            set({ renderStep: `Fitting ${garments[done]?.title.toLowerCase() ?? 'your look'} (${done + 1}/${total})` }),
          );
          // Ignore the result if the user changed the look while it rendered.
          if (JSON.stringify(get().selection) === snapshot) set({ renderedUrl: res.url });
          garments.forEach((g) => get().learn(items.find((i) => i.id === g.id), 2, 'render'));
          if (res.cached) get().showToast('Loaded from your recent renders (no credit used)');
        } catch (e) {
          set({ renderError: friendlyError(e) });
        } finally {
          set({ rendering: false, renderStep: null });
        }
      },

      setUserPhoto: (file) => {
        const prev = get().userPhoto;
        if (prev) URL.revokeObjectURL(prev.url);
        set({ userPhoto: file ? { blob: file, url: URL.createObjectURL(file), addedAt: Date.now() } : null, renderedUrl: null });
      },

      deleteAllPhotos: () => {
        get().setUserPhoto(null);
        set({ renderedUrl: null, consent: false });
        if (get().status.online) void api.forgetPhotos().catch(() => {});
        get().showToast('Your photos and renders were deleted');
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
      storage: createJSONStorage(() => idbStorage),
      // Photos and renders are never persisted: a reload deletes them.
      partialize: (s) => ({ items: s.items, outfits: s.outfits, scannedCount: s.scannedCount, prefs: s.prefs, styleUses: s.styleUses }),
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
