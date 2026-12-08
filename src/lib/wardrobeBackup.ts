import { z } from 'zod';
import { useStore } from '../store';

const slot = z.enum(['top', 'bottom', 'shoes', 'bag', 'hat']);
const id = z.string().min(1).max(150);
const word = z.string().max(180);
const date = z.iso.datetime();
const selection = z.object({ top: id.nullable(), bottom: id.nullable(), shoes: id.nullable(), bag: id.nullable(), hat: id.nullable() });
const item = z.object({
  id, name: word.min(1), slot, color: z.string().regex(/^#[\da-f]{6}$/i), colorName: word.optional(),
  pattern: word.optional(), season: word.optional(), style: word.optional(), store: word.optional(),
  warmth: z.number().min(0).max(3).optional(), rarity: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  price: z.number().nonnegative().optional(), wears: z.number().int().nonnegative(), owned: z.boolean(),
  imageUrl: z.string().max(3_000_000).regex(/^(?:https?:\/\/|data:image\/(?:jpeg|png|webp);base64,)/i).optional(),
  imageHash: z.string().regex(/^[\da-f]{64}$/).optional(), perceptualHash: z.string().regex(/^[01]{64}$/).optional(),
  lastWorn: date.optional(), addedAt: date.optional(),
});
const counts = z.record(z.string(), z.number().nonnegative());
export const wardrobeSchema = z.object({
  format: z.literal('fitlocker-wardrobe'),
  version: z.literal(1),
  items: z.array(item).max(2000),
  outfits: z.array(z.object({ id, name: word, selection })).max(2000),
  wearHistory: z.array(z.object({
    id, at: date, pieces: z.array(z.object({ id, name: word, previous: date.optional() })).max(5),
  })),
  prefs: z.object({ colors: counts, stores: counts, styles: counts, prices: z.array(z.number().nonnegative()).max(20), avoid: z.array(z.string()).max(300).default([]) }),
}).refine((data) => new Set(data.items.map((entry) => entry.id)).size === data.items.length
  && new Set(data.outfits.map((entry) => entry.id)).size === data.outfits.length, 'Duplicate identifiers');

export function wardrobeSnapshot() {
  const { items, outfits, wearHistory, prefs } = useStore.getState();
  return { format: 'fitlocker-wardrobe' as const, version: 1 as const, items, outfits, wearHistory, prefs };
}

export function restoreWardrobe(data: unknown) {
  const parsed = wardrobeSchema.parse(data);
  useStore.setState({ items: parsed.items, outfits: parsed.outfits, wearHistory: parsed.wearHistory, prefs: parsed.prefs,
    scannedCount: parsed.items.filter((entry) => entry.owned).length });
  useStore.getState().setSelection({ top: null, bottom: null, shoes: null, hat: null, bag: null });
}

export function exportWardrobe() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(wardrobeSnapshot())], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'fitlocker-wardrobe.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
