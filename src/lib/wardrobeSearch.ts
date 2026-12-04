import type { Item, Slot } from '../types';
import { colorName } from './color';

const categories: Record<Slot, string> = {
  top: 'top shirt tee blouse jacket coat sweater hoodie',
  bottom: 'bottom pants jeans trousers skirt shorts denim',
  shoes: 'shoe footwear sneaker boot sandal heel',
  hat: 'hat cap beanie headwear',
  bag: 'bag purse backpack tote',
};
const ignored = new Set('show me my clothes clothing pieces i wear worn items'.split(' '));
const singular = (word: string) => word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;

export function wardrobeMatches(item: Item, query: string) {
  const input = query.toLowerCase();
  const price = /\b(under|below|less than|at most|up to)\s*\$?\s*(\d+(?:\.\d+)?)/.exec(input);
  if (price && (item.price === undefined || (['at most', 'up to'].includes(price[1])
    ? item.price > Number(price[2]) : item.price >= Number(price[2])))) return false;
  const rarely = /\b(rarely|seldom|never|unworn)\b/.exec(input);
  if (rarely && item.wears > (['never', 'unworn'].includes(rarely[1]) ? 0 : 2)) return false;
  const words = input.replace(price?.[0] ?? '', '').replace(rarely?.[0] ?? '', '').match(/[a-z0-9]+/g) ?? [];
  const metadata = [item.name, item.colorName ?? colorName(item.color), item.pattern, item.season, item.style,
    categories[item.slot]].join(' ').toLowerCase().match(/[a-z0-9]+/g)?.map(singular) ?? [];
  return words.every((word) => ignored.has(word) || metadata.includes(singular(word)));
}
