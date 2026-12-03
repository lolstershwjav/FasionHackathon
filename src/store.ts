import { create } from 'zustand';
import type { Item, Outfit, Selection, Slot, Weather } from './types';
import { DEFAULT_SELECTION, OPTIONAL_SLOTS, REQUIRED_SLOTS, SEED_ITEMS, SEED_OUTFITS, WEATHER } from './data';
import { lightness } from './lib/color';
import { friendlyError, requestTryOn } from './api/tryon';

interface State {
  // Shared across tabs
  items: Item[];
  selection: Selection;
  outfits: Outfit[];
  scannedCount: number;
  renderedUrl: string | null; // cleared whenever the selection changes
  rendering: boolean;
  renderError: string | null;
  weather: Weather;
  consent: boolean;
  consentOpen: boolean;
  userPhoto: { blob: Blob; url: string } | null;
  toast: string | null;

  select: (slot: Slot, id: string) => void;
  setSelection: (sel: Selection) => void;
  shuffle: () => void;
  saveOutfit: () => void;
  applyOutfit: (id: string) => void;
  recommend: () => string;
  addItem: (item: Item) => void;
  openConsent: () => void;
  closeConsent: () => void;
  acceptConsent: () => void;
  renderLook: () => Promise<void>;
  setUserPhoto: (file: Blob | null) => void;
  deleteAllPhotos: () => void;
  showToast: (msg: string) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

export const useStore = create<State>((set, get) => ({
  items: SEED_ITEMS,
  selection: DEFAULT_SELECTION,
  outfits: SEED_OUTFITS,
  scannedCount: 4,
  renderedUrl: null,
  rendering: false,
  renderError: null,
  weather: WEATHER,
  consent: false,
  consentOpen: false,
  userPhoto: null,
  toast: null,

  select: (slot, id) => {
    const current = get().selection[slot];
    // Hats and bags can be deselected by tapping the selected card again.
    const next = OPTIONAL_SLOTS.includes(slot) && current === id ? null : id;
    get().setSelection({ ...get().selection, [slot]: next });
  },

  setSelection: (sel) => set({ selection: sel, renderedUrl: null, renderError: null }),

  shuffle: () => {
    const { items, selection } = get();
    const next = { ...selection };
    for (const slot of REQUIRED_SLOTS) {
      next[slot] = pick(items.filter((i) => i.owned && i.slot === slot)).id;
    }
    get().setSelection(next);
  },

  saveOutfit: () => {
    const { outfits, selection, items } = get();
    const name = `Outfit ${outfits.length + 1}`;
    const now = new Date().toISOString();
    const chosen = new Set(Object.values(selection).filter(Boolean));
    set({
      outfits: [...outfits, { id: `o-${Date.now()}`, name, selection: { ...selection } }],
      // Prototype: saving logs a wear for each owned piece in the look.
      items: items.map((i) => (i.owned && chosen.has(i.id) ? { ...i, wears: i.wears + 1, lastWorn: now } : i)),
    });
    get().showToast(`Saved "${name}" and logged a wear`);
  },

  applyOutfit: (id) => {
    const o = get().outfits.find((x) => x.id === id);
    if (!o) return;
    get().setSelection({ ...o.selection });
    get().showToast(`Wearing "${o.name}"`);
  },

  recommend: () => {
    const { items, weather, selection } = get();
    const owned = items.filter((i) => i.owned);
    const coldOrWet = weather.condition === 'rain' || weather.condition === 'snow' || weather.tempF < 55;
    // Prototype rule: dark, well-loved everyday pieces for bad weather; light ones for warm days.
    const score = (i: Item) =>
      (coldOrWet ? 1 - lightness(i.color) : lightness(i.color)) + i.wears / 100 - i.rarity * 0.3;
    const best = (slot: Slot) => owned.filter((i) => i.slot === slot).sort((a, b) => score(b) - score(a))[0];

    const top = best('top');
    const bottom = best('bottom');
    const shoes = best('shoes');
    const hat = coldOrWet ? owned.find((i) => i.id === 'h-beanie') ?? best('hat') : null;
    get().setSelection({ top: top.id, bottom: bottom.id, shoes: shoes.id, hat: hat?.id ?? null, bag: selection.bag });

    const names = [top, bottom, shoes].map((i) => i.name.toLowerCase());
    const list = hat ? `${names.join(', ')} and a ${hat.name.toLowerCase()}` : `${names[0]}, ${names[1]} and ${names[2]}`;
    return `Picked for ${weather.note}: ${list}.`;
  },

  addItem: (item) => {
    set({ items: [...get().items, item], scannedCount: get().scannedCount + 1 });
    get().showToast(`${item.name} added to your Locker`);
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
    // Multi-garment looks: the API takes one garment per call. For now we
    // render the shirt; chaining pants/shoes is an open question (spec §16).
    const top = items.find((i) => i.id === selection.top);
    set({ rendering: true, renderError: null });
    try {
      const url = await requestTryOn({
        photo: userPhoto?.blob ?? null,
        garmentImageUrl: top?.imageUrl,
        garmentTitle: top?.name ?? 'Top',
      });
      // Ignore the result if the user changed the look while it rendered.
      if (JSON.stringify(get().selection) === snapshot) set({ renderedUrl: url });
    } catch (e) {
      set({ renderError: friendlyError(e) });
    } finally {
      set({ rendering: false });
    }
  },

  setUserPhoto: (file) => {
    const prev = get().userPhoto;
    if (prev) URL.revokeObjectURL(prev.url);
    set({ userPhoto: file ? { blob: file, url: URL.createObjectURL(file) } : null, renderedUrl: null });
  },

  deleteAllPhotos: () => {
    get().setUserPhoto(null);
    set({ renderedUrl: null, consent: false });
    get().showToast('Your photos and renders were deleted');
  },

  showToast: (msg) => {
    clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },
}));

export const useItem = (id: string | null) => useStore((s) => (id ? s.items.find((i) => i.id === id) ?? null : null));
