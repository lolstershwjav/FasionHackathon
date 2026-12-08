/** Browser client for our own backend's non-try-on routes (status + AI). */
import { createStore, get as idbGet, set as idbSet } from 'idb-keyval';
import { apiUrl, HAS_API } from './base';
import { imageDigest } from '../lib/imaging';
import type { Item, Preferences, Selection, StylistLook, Weather } from '../types';

export interface ServerStatus {
  online: boolean;
  sync?: boolean;
  tryon: boolean; // CLOTHSY_API_KEY configured
  ai: boolean; // GEMINI_API_KEY or ANTHROPIC_API_KEY configured
  aiProvider?: 'gemini' | 'claude' | null;
}

export async function fetchStatus(): Promise<ServerStatus> {
  if (!HAS_API) return { online: false, tryon: false, ai: false };
  try {
    const r = await fetch(apiUrl('/api/status'), { signal: AbortSignal.timeout(6500) });
    if (!r.ok) throw new Error();
    const j = await r.json();
    return { online: true, tryon: !!j.tryon, ai: !!j.ai, aiProvider: j.aiProvider ?? null, sync: j.sync === true };
  } catch {
    return { online: false, tryon: false, ai: false };
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(apiUrl(path), { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? j?.error?.code ?? `HTTP ${r.status}`);
  return j as T;
}

export interface GarmentTags {
  isClothing: boolean;
  name: string;
  slot: Item['slot'];
  colorHex: string;
  colorName: string;
  pattern: string;
  season: string;
  style: string;
  warmth: number;
}

// Tags are kept on this device by image digest, so re-scanning or re-importing the same garment is free.
let tagStore: ReturnType<typeof createStore> | null = null;
export async function aiTag(image: string): Promise<GarmentTags> {
  const key = await imageDigest(image);
  const store = (tagStore ??= createStore('fitlocker-ai', 'tags'));
  const hit = await idbGet<GarmentTags>(key, store).catch(() => undefined);
  if (hit) return hit;
  const tags = await post<GarmentTags>('/api/ai/tag', { image });
  void idbSet(key, tags, store).catch(() => {});
  return tags;
}

const DAY = 864e5;
// Only the fields the stylist reads: no images, hashes or hex colours in the closet list.
const forAi = (i: Item) => ({
  id: i.id, name: i.name, slot: i.slot, colorName: i.colorName, color: i.colorName ? undefined : i.color,
  pattern: i.pattern, style: i.style, season: i.season, owned: i.owned,
  ...(i.owned
    ? { wears: i.wears, daysSinceWorn: i.lastWorn ? Math.round((Date.now() - new Date(i.lastWorn).getTime()) / DAY) : null }
    : { price: i.price, store: i.store }),
});

// Same question, same closet, same weather in this session: reuse the answer instead of asking again.
const looks = new Map<string, StylistLook>();

export async function aiStyle(args: {
  prompt: string;
  image?: string;
  items: Item[];
  weather: Weather;
  preferences: Preferences;
  budget?: number;
}): Promise<StylistLook> {
  const body = JSON.stringify({
    prompt: args.prompt,
    image: args.image,
    closet: args.items.filter((i) => i.owned).map(forAi),
    shop: args.items.filter((i) => !i.owned).map(forAi),
    weather: { tempF: Math.round(args.weather.tempF / 5) * 5, condition: args.weather.condition },
    preferences: args.preferences,
    budget: args.budget,
  });
  const key = await imageDigest(body);
  const hit = looks.get(key);
  if (hit) return hit;
  const out = await post<Omit<StylistLook, 'source'> & { selection: Selection }>('/api/ai/style', JSON.parse(body));
  const look: StylistLook = { ...out, source: 'ai' };
  if (looks.size > 50) looks.delete(looks.keys().next().value!);
  looks.set(key, look);
  return look;
}
