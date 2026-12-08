// Prototype stand-in data. Replace with your backend / account storage.
import type { BagSize, Category, Destination, Item, Outfit, Rarity, Selection, Slot, Tab, Weather } from './types';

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
  bottom: 'Pants & skirts',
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

const starterPhotos: Record<string, { file: string; name: string; slot: Slot }> = {
  't-black': { file: 'black-tee.jpg', name: 'Black tee', slot: 'top' },
  't-white': { file: 'white-oxford.jpg', name: 'White oxford', slot: 'top' },
  'b-blue': { file: 'blue-jeans.jpg', name: 'Blue jeans', slot: 'bottom' },
  'b-khaki': { file: 'khaki-chinos.jpg', name: 'Khaki chinos', slot: 'bottom' },
  'b-skirt': { file: 'pleated-skirt.jpg', name: 'Pleated skirt', slot: 'bottom' },
};

export function isStarterPiece(item: Item) {
  const photo = starterPhotos[item.id];
  return item.owned && !!photo && item.name === photo.name && item.slot === photo.slot;
}

export function withStarterPhotos(items: Item[]): Item[] {
  return items.map((item) => {
    if (!isStarterPiece(item) || item.imageUrl) return item;
    const imageUrl = new URL(`demo/${starterPhotos[item.id].file}`, document.baseURI).href;
    return { ...item, imageUrl };
  });
}

export const SEED_ITEMS: Item[] = withStarterPhotos([
  // Closet: shirts
  own('t-black', 'Black tee', 'top', '#1f1f22', 0, 17, 14, 2),
  own('t-white', 'White oxford', 'top', '#f3f1ea', 0, 45, 9, 5),
  own('t-rust', 'Rust knit', 'top', '#b5532c', 1, 60, 6, 12),
  own('t-stripe', 'Breton stripe', 'top', '#2b3a67', 1, 38, 3, 40, { pattern: 'Striped' }),
  own('t-denim', 'Denim shirt', 'top', '#4a6d9c', 0, 50, 2, 120),
  own('t-sequin', 'Sequin top', 'top', '#c9a2e8', 2, 85, 1, 200),
  // Closet: pants
  own('b-black', 'Black jeans', 'bottom', '#232326', 0, 55, 18, 1),
  own('b-blue', 'Blue jeans', 'bottom', '#3f5f8f', 0, 48, 11, 6),
  own('b-khaki', 'Khaki chinos', 'bottom', '#c2a878', 0, 40, 5, 20),
  own('b-cargo', 'Olive cargos', 'bottom', '#5d6b3c', 1, 52, 1, 95),
  own('b-plaid', 'Plaid trousers', 'bottom', '#7a3b3b', 2, 90, 0, null),
  own('b-skirt', 'Pleated skirt', 'bottom', '#2b344e', 1, 46, 3, 10, { style: 'classic', season: 'All year', colorName: 'Navy' }),
  // Closet: shoes
  own('s-hightop', 'High-tops', 'shoes', '#2a2a2e', 1, 65, 20, 1),
  own('s-white', 'White sneakers', 'shoes', '#f5f5f2', 0, 70, 15, 3),
  own('s-chelsea', 'Chelsea boots', 'shoes', '#5b3a24', 1, 120, 4, 30),
  own('s-loafer', 'Loafers', 'shoes', '#7b1e2b', 2, 95, 0, 150),
  // Closet: head wear
  own('h-beanie', 'Beanie', 'hat', '#36363b', 0, 15, 7, 4),
  own('h-cap', 'Ball cap', 'hat', '#2f4a7a', 0, 22, 3, 25),
  own('h-bucket', 'Bucket hat', 'hat', '#d9c79a', 1, 28, 1, 100),
  own('h-tophat', 'Top hat', 'hat', '#141414', 2, 70, 0, null),
  // Closet: bags
  own('g-tote', 'Canvas tote', 'bag', '#e6dcc8', 0, 20, 10, 2),
  own('g-cross', 'Crossbody', 'bag', '#8a4b2a', 1, 65, 2, 60),
  own('g-back', 'Backpack', 'bag', '#3b4a3f', 0, 55, 4, 15),

  // Shop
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
]);

export const STYLES = ['any', 'streetwear', 'minimal', 'classic'] as const;
export const STORES = Array.from(new Set(SEED_ITEMS.filter((i) => i.store).map((i) => i.store!)));

export const DEFAULT_SELECTION: Selection = {
  top: 't-black',
  bottom: 'b-black',
  shoes: 's-hightop',
  hat: null,
  bag: null,
};

export const SEED_OUTFITS: Outfit[] = [
  {
    id: 'o-rainy',
    name: 'Rainy Tuesday',
    selection: { top: 't-black', bottom: 'b-black', shoes: 's-hightop', hat: 'h-beanie', bag: null },
  },
  {
    id: 'o-brunch',
    name: 'Brunch',
    selection: { top: 't-white', bottom: 'b-khaki', shoes: 's-white', hat: null, bag: 'g-tote' },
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
