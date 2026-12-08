/** Browser client for our own backend's non-try-on routes (status + AI). */
import { apiUrl, HAS_API } from './base';
import type { Item, Preferences, Selection, StylistLook, Weather } from '../types';

export interface ServerStatus {
  online: boolean;
  sync?: boolean;
  tryon: boolean; // CLOTHSY_API_KEY configured
  ai: boolean; // Gemini or Claude key configured
  aiProvider?: string | null;
}

export async function fetchStatus(): Promise<ServerStatus> {
  if (!HAS_API) return { online: false, tryon: false, ai: false, aiProvider: null };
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

export const aiTag = (image: string) => post<GarmentTags>('/api/ai/tag', { image });

const DAY = 864e5;
const forAi = (i: Item) => ({
  ...i,
  imageUrl: undefined, // never ship images in the closet list
  daysSinceWorn: i.lastWorn ? Math.round((Date.now() - new Date(i.lastWorn).getTime()) / DAY) : null,
});

export async function aiStyle(args: {
  prompt: string;
  image?: string;
  items: Item[];
  weather: Weather;
  preferences: Preferences;
  budget?: number;
  anchorItemId?: string;
}): Promise<StylistLook> {
  const out = await post<Omit<StylistLook, 'source'> & { selection: Selection }>('/api/ai/style', {
    prompt: args.prompt,
    image: args.image,
    closet: args.items.filter((i) => i.owned).map(forAi),
    shop: args.items.filter((i) => !i.owned).map(forAi),
    weather: args.weather,
    preferences: args.preferences,
    budget: args.budget,
    anchorItemId: args.anchorItemId,
  });
  return { ...out, source: 'ai' };
}
