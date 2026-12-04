export type Slot = 'top' | 'bottom' | 'shoes' | 'bag' | 'hat';
export type Category = 'top' | 'bottom' | 'hat' | 'acc'; // 'acc' contains shoes + bag
export type Rarity = 0 | 1 | 2; // Everyday, Statement, Special
export type Tab = 'locker' | 'stylist' | 'shop' | 'scan' | 'pack' | 'stats';

export interface Item {
  id: string;
  name: string;
  slot: Slot;
  imageUrl?: string; // background-removed cutout (public HTTPS for Clothsy)
  color: string; // hex, used for swatches and the instant preview
  pattern?: string;
  season?: string;
  style?: string;
  colorName?: string;
  warmth?: number; // 0 light .. 3 heavy
  rarity: Rarity;
  price?: number;
  store?: string;
  wears: number;
  lastWorn?: string; // ISO date
  addedAt?: string; // ISO date; missing = owned for a long time
  owned: boolean; // true = in closet, false = shop item
  // Catalogue products (from the backend) also carry:
  brand?: string;
  currency?: string; // ISO code, default USD
  productUrl?: string; // the shop's product page
  sizes?: string[];
  source?: 'demo' | 'verified'; // demo = illustrative data, verified = checked against the shop page
  verifiedAt?: string; // ISO date the price/link was last checked
}

/** How fresh the shop catalogue is (from the backend). */
export interface CatalogFreshness {
  demo: number;
  verified: number;
  oldestVerifiedAt: string | null;
  newestVerifiedAt: string | null;
  label: string;
}

export interface StyleCredits {
  day: string;
  used: number;
  bonus: number;
  free: number;
  left: number;
}

export type Selection = Record<Slot, string | null>;

export interface Outfit {
  id: string;
  name: string;
  selection: Selection;
}

export type BagSize = 'Backpack' | 'Carry-on' | 'Checked bag';

export interface PackRequest {
  destination: string;
  days: number;
  bag: BagSize;
  laundry: boolean;
}

export type Climate = 'hot' | 'mild' | 'cold';

export interface Weather {
  tempF: number;
  note: string;
  condition: 'rain' | 'sun' | 'cloud' | 'snow';
}

export interface Destination {
  name: string;
  tempF: number;
  note: string;
  climate: Climate;
}

/** Learned from what the user saves, renders and taps. Counts, not probabilities. */
export interface Preferences {
  styles: Record<string, number>;
  stores: Record<string, number>;
  colors: Record<string, number>;
  prices: number[]; // prices of shop items the user showed interest in (last 20)
}

export interface StylistLook {
  reply: string;
  outfitName: string;
  selection: Selection;
  shopPicks: { id: string; reason: string }[];
  inspirationPieces: { description: string; matchedId: string | null }[];
  source: 'ai' | 'rules';
}
