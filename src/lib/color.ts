import type { Item } from '../types';

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** Returns [hue 0-360, saturation 0-1, lightness 0-1]. */
export function hexToHsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

/** Blacks, whites, greys, navy, denim, khaki: things that go with almost anything. */
export function isNeutral(hex: string): boolean {
  const [h, s, l] = hexToHsl(hex);
  if (s < 0.22 || l < 0.18 || l > 0.88) return true;
  if (h >= 200 && h <= 230 && s < 0.5) return true; // navy / denim
  if (h >= 30 && h <= 50 && s < 0.45 && l > 0.5) return true; // khaki / beige
  return false;
}

export function goesWith(a: Item, b: Item): boolean {
  if (isNeutral(a.color) || isNeutral(b.color)) return true;
  const ha = hexToHsl(a.color)[0];
  const hb = hexToHsl(b.color)[0];
  const diff = Math.min(Math.abs(ha - hb), 360 - Math.abs(ha - hb));
  return diff < 40 || Math.abs(diff - 180) < 25; // analogous or complementary
}

/** Which slots are worn together closely enough that colour pairing matters. */
const PAIRS_WITH: Record<Item['slot'], Item['slot'][]> = {
  top: ['bottom', 'hat'],
  bottom: ['top', 'shoes'],
  shoes: ['bottom'],
  hat: ['top'],
  bag: ['top', 'bottom'],
};

/** How many closet items in related slots this item pairs with. */
export function goesWithCount(item: Item, closet: Item[]): number {
  return closet.filter((c) => PAIRS_WITH[item.slot].includes(c.slot) && goesWith(item, c)).length;
}

const NAMED: [string, string][] = [
  ['Black', '#1e1e1e'], ['White', '#f2f2f2'], ['Gray', '#8a8a8a'], ['Navy', '#24345a'],
  ['Blue', '#3f6fb5'], ['Denim', '#4a6d9c'], ['Green', '#3f7a4a'], ['Olive', '#5d6b3c'],
  ['Khaki', '#c2a878'], ['Beige', '#e0d3b8'], ['Brown', '#6b4226'], ['Rust', '#b5532c'],
  ['Red', '#c0392b'], ['Burgundy', '#7b1e2b'], ['Pink', '#e7a1b5'], ['Purple', '#7d4fb3'],
  ['Lavender', '#c9a2e8'], ['Yellow', '#e5c13b'], ['Orange', '#e0782d'], ['Teal', '#2f8f8a'],
];

export function colorName(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  let best = NAMED[0][0];
  let bestD = Infinity;
  for (const [name, h] of NAMED) {
    const [r2, g2, b2] = hexToRgb(h);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

export function lightness(hex: string): number {
  return hexToHsl(hex)[2];
}
