/**
 * Non-AI recommendation logic. Runs instantly in the browser and is the fallback
 * when the AI stylist isn't configured.
 */
import type { Item, Preferences, Selection, StylistLook, Weather } from '../types';
import { goesWith, goesWithCount, lightness } from './color';
import { topPrefs } from '../store';

const DAY = 864e5;

/** How many new top+bottom+shoes outfits this shop item makes possible with the closet. */
export function outfitsUnlocked(item: Item, closet: Item[]): number {
  const by = (slot: Item['slot']) => closet.filter((i) => i.slot === slot);
  const tops = item.slot === 'top' ? [item] : by('top');
  const bottoms = item.slot === 'bottom' ? [item] : by('bottom');
  const shoes = item.slot === 'shoes' ? [item] : by('shoes');
  if (!['top', 'bottom', 'shoes'].includes(item.slot)) return goesWithCount(item, closet);
  let n = 0;
  for (const t of tops) for (const b of bottoms) if (goesWith(t, b)) for (const s of shoes) if (goesWith(b, s)) n++;
  return n;
}

/** Score a shop item for this user: closet fit first, then learned taste, then price fit. */
export function shopScore(item: Item, closet: Item[], prefs: Preferences) {
  const goes = goesWithCount(item, closet);
  const t = topPrefs(prefs);
  const total = (r: Record<string, number>) => Object.values(r).reduce((a, v) => a + v, 0) || 1;
  const styleAff = item.style ? (prefs.styles[item.style] ?? 0) / total(prefs.styles) : 0;
  const storeAff = item.store ? (prefs.stores[item.store] ?? 0) / total(prefs.stores) : 0;
  const priceFit = t.avgPrice && item.price ? 1 - Math.min(1, Math.abs(item.price - t.avgPrice) / t.avgPrice) : 0;
  const score = goes + styleAff * 4 + storeAff * 2 + priceFit * 1.5;
  let reason: string | null = null;
  if (styleAff > 0.3 && item.style === t.style) reason = `Because you like ${item.style}`;
  else if (storeAff > 0.3 && item.store === t.store) reason = `You often pick ${item.store}`;
  return { goes, score, reason };
}

/* ---------------- Rule-based stylist (fallback) ---------------- */

const OCCASIONS: { words: RegExp; style: string[]; rarity: number; note: string }[] = [
  { words: /date|dinner|party|night out|club/i, style: ['classic', 'minimal', 'formal'], rarity: 2, note: 'Dressed up a notch with a statement piece.' },
  { words: /interview|work|office|meeting|presentation/i, style: ['classic', 'minimal', 'formal'], rarity: 0, note: 'Clean and polished, nothing loud.' },
  { words: /gym|run|sport|hike/i, style: ['sporty', 'streetwear'], rarity: 0, note: 'Comfortable and easy to move in.' },
  { words: /street|skate|concert|festival/i, style: ['streetwear'], rarity: 1, note: 'Relaxed streetwear energy.' },
];

export function ruleStylist(prompt: string, items: Item[], weather: Weather, prefs: Preferences, anchorItemId?: string): StylistLook {
  const allCloset = items.filter((i) => i.owned);
  const avoid = new Set(prefs.avoid ?? []);
  const isAvoided = (i: Item) => [
    'item:' + i.id,
    i.style && i.style !== 'any' ? 'style:' + i.style.toLowerCase() : null,
    'color:' + String(i.colorName ?? i.color).toLowerCase(),
    'type:' + i.slot,
  ].some((token) => token && avoid.has(token));
  const closet = allCloset.filter((i) => !isAvoided(i));
  const shop = items.filter((i) => !i.owned && !isAvoided(i));
  const anchor = allCloset.find((i) => i.id === anchorItemId) ?? null;
  const occ = OCCASIONS.find((o) => o.words.test(prompt));
  const wantsUnworn = /haven'?t worn|unworn|forgot|rarely|new combo|different/i.test(prompt);
  const budget = Number(/\$\s?(\d+)/.exec(prompt)?.[1] ?? /under (\d+)/i.exec(prompt)?.[1]) || undefined;
  const coldOrWet = weather.condition === 'rain' || weather.condition === 'snow' || weather.tempF < 55;

  const score = (i: Item) => {
    let s = 0;
    if (occ) s += (i.style && occ.style.includes(i.style) ? 1 : 0) + (i.rarity === occ.rarity ? 0.6 : 0);
    if (wantsUnworn) s += Math.min(1, (Date.now() - new Date(i.lastWorn ?? 0).getTime()) / (120 * DAY));
    else s += i.wears / 40;
    s += (coldOrWet ? 1 - lightness(i.color) : lightness(i.color)) * 0.4;
    if (i.warmth !== undefined) s += 0.5 - Math.abs(i.warmth - (coldOrWet ? 2 : weather.tempF > 78 ? 0 : 1)) * 0.25;
    return s + Math.random() * 0.15; // a little variety on re-ask
  };
  const best = (slot: Item["slot"], anchorPiece?: Item) => {
    if (anchorPiece?.slot === slot) return anchorPiece;
    const candidates = closet.filter((item) => item.slot === slot);
    return candidates
      .map((item) => ({ item, score: score(item) + (anchorPiece && goesWith(anchorPiece, item) ? 0.8 : 0) }))
      .sort((a, b) => b.score - a.score)[0]?.item;
  };

  const top = best("top", anchor ?? undefined);
  const bottom = best("bottom", anchor ?? top);
  const shoes = best("shoes", anchor ?? bottom);
  const hat = anchor?.slot === "hat" ? anchor : coldOrWet ? (best("hat", top) ?? null) : null;
  const bag = anchor?.slot === "bag" ? anchor : null;
  const selection: Selection = {
    top: top?.id ?? null,
    bottom: bottom?.id ?? null,
    shoes: shoes?.id ?? null,
    hat: hat?.id ?? null,
    bag: bag?.id ?? null,
  };

  const picks = shop
    .filter((item) => !budget || (item.price ?? 0) <= budget)
    .map((item) => ({ item, ...shopScore(item, closet, prefs), unlocks: outfitsUnlocked(item, closet) }))
    .sort((a, b) => b.unlocks + b.score - (a.unlocks + a.score))
    .slice(0, 2)
    .map(({ item, unlocks }) => ({ id: item.id, reason: "Unlocks " + unlocks + " new outfits with what you own" }));

  const why = [
    occ?.note,
    wantsUnworn ? "Built around pieces you have not worn lately." : null,
    "Works for " + weather.tempF + "°F and " + weather.note + ".",
    weather.windMph !== undefined && weather.windMph >= 15 ? "The layers account for the wind." : null,
  ].filter(Boolean).join(" ");
  const outfitPieces = [top?.name, bottom?.name, shoes?.name, hat?.name, bag?.name].filter(Boolean);
  const reply = outfitPieces.length
    ? outfitPieces.join(", ") + ". " + why
    : "I could not find a wardrobe combination that respects all your exclusions. Try removing one preference or adding another item.";

  return {
    reply,
    outfitName: occ ? prompt.trim().split(" ").slice(0, 3).join(" ") : "Today's pick",
    selection,
    shopPicks: picks,
    inspirationPieces: [],
    accessories: [],
    source: "rules",
  };
}
