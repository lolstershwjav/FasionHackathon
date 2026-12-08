// Prototype stand-in data. Replace with your backend / account storage.
import type { BagSize, Category, Destination, Item, Outfit, Rarity, Selection, Slot, Tab, Weather } from './types';
import { TEST_LOCKER_ITEMS } from './testLocker';

export const TABS: { id: Tab; label: string }[] = [
  { id: 'locker', label: 'Locker' },
  { id: 'scan', label: 'Scan' },
  { id: 'stylist', label: 'Stylist' },
  { id: 'shop', label: 'Shop' },
  { id: 'profile', label: 'Profile' },
  { id: 'pack', label: 'Pack' },
  { id: 'stats', label: 'Statistics' },
];

export const RARITY_LABEL = ['Everyday', 'Statement', 'Special'] as const;

export const CATEGORIES: Category[] = ['top', 'bottom', 'hat', 'acc'];
export const CATEGORY_LABEL: Record<Category, string> = {
  top: 'Shirts',
  bottom: 'Pants',
  hat: 'Head wear',
  acc: 'Accessories',
};
export const CATEGORY_SLOTS: Record<Category, Slot[]> = {
  top: ['top'],
  bottom: ['bottom'],
  hat: ['hat'],
  acc: ['shoes', 'bag'],
};
/** "Try these with it" pulls from this related slot. */
export const RELATED_SLOT: Record<Category, Slot> = {
  top: 'bottom',
  bottom: 'shoes',
  hat: 'top',
  acc: 'top',
};
export const OPTIONAL_SLOTS: Slot[] = ['hat', 'bag'];
export const REQUIRED_SLOTS: Slot[] = ['top', 'bottom', 'shoes'];

export const PERSONALIZE_GOAL = 8;

const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString();

function own(
  id: string, name: string, slot: Slot, color: string, rarity: Rarity,
  price: number, wears: number, lastWornDays: number | null, extra: Partial<Item> = {},
): Item {
  return {
    id, name, slot, color, rarity, price, wears, owned: true,
    lastWorn: lastWornDays === null ? undefined : daysAgo(lastWornDays),
    pattern: 'Solid', ...extra,
  };
}

function shop(
  id: string, name: string, slot: Slot, color: string, rarity: Rarity,
  price: number, store: string, style: string, extra: Partial<Item> = {},
): Item {
  return { id, name, slot, color, rarity, price, store, style, wears: 0, owned: false, pattern: 'Solid', ...extra };
}

const STARTER_IDS = new Set(["test-shirt-01", "test-shirt-02", "test-pants-01", "test-pants-02"]);

export function isStarterPiece(item: Item) {
  return item.owned && STARTER_IDS.has(item.id);
}

export function withStarterPhotos(items: Item[]): Item[] {
  return items;
}

export const SEED_ITEMS: Item[] = [
  ...TEST_LOCKER_ITEMS,

  // Shop suggestions remain separate from the 95 owned test pieces.
  shop('shop-1', 'Straight-leg jeans', 'bottom', '#5577a8', 0, 42, 'Denim Depot', 'streetwear'),
  shop('shop-2', 'Wide-leg jeans', 'bottom', '#2e4870', 1, 58, 'Thread & Co', 'minimal'),
  shop('shop-3', 'Raw selvedge jeans', 'bottom', '#1c2a44', 2, 96, 'Indigo Lab', 'classic'),
  shop('shop-4', 'Boxy graphic tee', 'top', '#e8e3d3', 0, 24, 'Street Supply', 'streetwear'),
  shop('shop-5', 'Varsity overshirt', 'top', '#1d3b2a', 1, 68, 'Street Supply', 'streetwear'),
  shop('shop-6', 'Chunky runners', 'shoes', '#d8d3c8', 1, 89, 'Sole Shop', 'streetwear'),
  shop('shop-7', 'Canvas low-tops', 'shoes', '#a33a2c', 0, 45, 'Sole Shop', 'classic'),
  shop('shop-8', 'Fisherman beanie', 'hat', '#c4552c', 0, 18, 'Thread & Co', 'streetwear'),
  shop('shop-9', 'Mini shoulder bag', 'bag', '#e0b13b', 1, 39, 'Carry Co', 'minimal'),
  shop('shop-10', 'Linen camp shirt', 'top', '#b7c9a8', 0, 36, 'Thread & Co', 'minimal'),
  shop('shop-11', 'Pleated trousers', 'bottom', '#6a6a6a', 1, 64, 'Tailor Row', 'classic'),
  shop('shop-12', 'Chrome cap', 'hat', '#b8bec6', 2, 32, 'Street Supply', 'streetwear'),
];

export const STYLES = ['any', 'streetwear', 'minimal', 'classic'] as const;
export const STORES = Array.from(new Set(SEED_ITEMS.filter((i) => i.store).map((i) => i.store!)));

export const DEFAULT_SELECTION: Selection = {
  top: 'test-shirt-01',
  bottom: 'test-pants-01',
  shoes: 'test-accessory-01',
  hat: null,
  bag: null,
};

export const SEED_OUTFITS: Outfit[] = [
  {
    id: 'o-rainy',
    name: 'Rainy Tuesday',
    selection: { top: 'test-shirt-01', bottom: 'test-pants-01', shoes: 'test-accessory-01', hat: 'test-headwear-01', bag: null },
  },
  {
    id: 'o-brunch',
    name: 'Brunch',
    selection: { top: 'test-shirt-02', bottom: 'test-pants-03', shoes: 'test-accessory-02', hat: null, bag: 'test-accessory-16' },
  },
];

export const WEATHER: Weather = { tempF: 48, note: 'rain later', condition: 'rain' };

export const DESTINATIONS: Destination[] = [
  { name: 'Miami', tempF: 86, note: 'humid', climate: 'hot' },
  { name: 'Tokyo', tempF: 74, note: 'clear skies', climate: 'mild' },
  { name: 'Paris', tempF: 61, note: 'partly cloudy', climate: 'mild' },
  { name: 'Seattle', tempF: 54, note: 'drizzle', climate: 'mild' },
  { name: 'Denver', tempF: 34, note: 'snow showers', climate: 'cold' },
  { name: 'Reykjavik', tempF: 38, note: 'windy', climate: 'cold' },
];

export const BAG_CAPACITY: Record<BagSize, number> = {
  Backpack: 4,
  'Carry-on': 7,
  'Checked bag': 12,
};
