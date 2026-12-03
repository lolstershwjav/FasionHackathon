export type Slot = 'top' | 'bottom' | 'shoes' | 'bag' | 'hat';
export type Category = 'top' | 'bottom' | 'hat' | 'acc'; // 'acc' contains shoes + bag
export type Rarity = 0 | 1 | 2; // Everyday, Statement, Special
export type Tab = 'locker' | 'shop' | 'scan' | 'pack' | 'stats';

export interface Item {
  id: string;
  name: string;
  slot: Slot;
  imageUrl?: string; // background-removed cutout (public HTTPS for Clothsy)
  color: string; // hex, used for swatches and the instant preview
  pattern?: string;
  season?: string;
  style?: string;
  rarity: Rarity;
  price?: number;
  store?: string;
  wears: number;
  lastWorn?: string; // ISO date
  addedAt?: string; // ISO date; missing = owned for a long time
  owned: boolean; // true = in closet, false = shop item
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
