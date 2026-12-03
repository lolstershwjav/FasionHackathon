import type { Slot } from '../types';

/** Words that point to a slot. Used by Shop search and web-import tagging. */
export const SLOT_WORDS: Record<Slot, string[]> = {
  top: ['shirt', 'tee', 'top', 'tshirt', 't-shirt', 'blouse', 'sweater', 'hoodie', 'knit', 'jacket', 'cardigan', 'polo', 'tank'],
  bottom: ['pants', 'jeans', 'trousers', 'bottoms', 'denim', 'shorts', 'skirt', 'chinos', 'leggings', 'joggers', 'cargo'],
  shoes: ['shoes', 'shoe', 'sneakers', 'sneaker', 'runners', 'boots', 'boot', 'loafers', 'heels', 'sandals', 'trainers'],
  hat: ['hat', 'cap', 'beanie', 'head', 'beret', 'bucket'],
  bag: ['bag', 'tote', 'purse', 'backpack', 'crossbody', 'clutch', 'handbag'],
};

/** Best-guess slot from a product title or file name, or null if nothing matches. */
export function slotFromText(text: string): Slot | null {
  const words = text.toLowerCase().split(/[^a-z-]+/);
  // Check shoes/hat/bag first: "denim jacket" is a top, "jean shorts" a bottom,
  // but "boot-cut jeans" should not become shoes, so bottoms beat shoes on ties.
  const order: Slot[] = ['bag', 'hat', 'bottom', 'shoes', 'top'];
  for (const slot of order) {
    if (words.some((w) => SLOT_WORDS[slot].includes(w))) return slot;
  }
  return null;
}
