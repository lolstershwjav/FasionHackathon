import type { Item, Selection } from '../types';
import { goesWith } from './color';

export function isUnderused(item: Item, now: number) {
  const lastUse = item.lastWorn ?? item.addedAt;
  return lastUse ? now - Date.parse(lastUse) >= 90 * 864e5 : item.wears === 0;
}

export function sameSelection(first: Selection, second: Selection) {
  return first.top === second.top && first.bottom === second.bottom && first.shoes === second.shoes
    && first.hat === second.hat && first.bag === second.bag;
}

export function suggestPieceLooks(anchor: Item, wardrobe: Item[]): Selection[] {
  if (!anchor.owned) return [];
  const owned = wardrobe.filter((item) => item.owned);
  const inSlot = (slot: Item['slot']) => owned.filter((item) => item.slot === slot);
  const choices = (slot: 'top' | 'bottom') => {
    if (anchor.slot === slot) return [anchor];
    const options = inSlot(slot);
    return options.length ? options : [null];
  };
  const shoes = inSlot('shoes');

  const pairs = choices('top').flatMap((top) => choices('bottom').map((bottom) => {
    const shoeChoices = anchor.slot === 'shoes' ? [anchor] : shoes.filter((item) => !bottom || goesWith(bottom, item));
    const [shoe, alternateShoe] = shoeChoices;
    const core = [top, bottom].filter((piece): piece is Item => Boolean(piece));
    const anchorMatches = core.filter((piece) => piece.id === anchor.id || goesWith(anchor, piece)).length;
    const colorScore = 2 * anchorMatches + (top && bottom && goesWith(top, bottom) ? 3 : 0);
    const photoCount = core.filter((piece) => piece.imageUrl).length;
    const selection: Selection = {
      top: top?.id ?? null,
      bottom: bottom?.id ?? null,
      shoes: shoe?.id ?? null,
      hat: anchor.slot === 'hat' ? anchor.id : null,
      bag: anchor.slot === 'bag' ? anchor.id : null,
    };
    return { selection, colorScore, photoCount, alternateShoe };
  })).sort((a, b) => b.colorScore - a.colorScore || b.photoCount - a.photoCount);

  const [best, second] = pairs;
  if (second) return [best.selection, second.selection];
  if (best.alternateShoe) return [best.selection, { ...best.selection, shoes: best.alternateShoe.id }];
  const accessory = owned.find((item) => (item.slot === 'hat' || item.slot === 'bag') &&
    item.slot !== anchor.slot && goesWith(anchor, item));
  if (accessory) return [best.selection, { ...best.selection, [accessory.slot]: accessory.id }];
  return [best.selection];
}
