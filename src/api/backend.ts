/** Browser client for the backend's data routes: session, wardrobe, outfits, preferences, feedback, catalogue, credits. */
import type { CatalogFreshness, Item, Outfit, Preferences, Rarity, Slot, StyleCredits } from '../types';
import { apiFetch } from './base';

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await apiFetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? `http_${r.status}`);
  return body as T;
}
const withBody = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});
const enc = encodeURIComponent;

/** A catalogue product as the backend returns it (see docs/API.md). */
export interface Product {
  id: string;
  category: Slot;
  name: string;
  imageUrl: string | null;
  price: number | null;
  currency: string;
  brand: string | null;
  store: string | null;
  url: string | null;
  sizes: string[];
  colors: string[];
  colorHex: string;
  colorName: string | null;
  style: string | null;
  rarity: number;
  available: boolean;
  source: 'demo' | 'verified';
  verifiedAt: string | null;
}

export interface CatalogResult {
  items: Product[];
  total: number;
  limit: number;
  offset: number;
  facets: { categories: string[]; brands: string[]; stores: string[]; styles: string[]; colors: string[] };
  freshness: CatalogFreshness;
}

export interface RemoteState {
  items: Item[];
  outfits: Outfit[];
  preferences: Preferences;
  profile: { displayName: string | null; sizes: Record<string, string>; budget: number | null };
  credits: { style: StyleCredits };
}

export type FeedbackKind = 'view' | 'tap' | 'like' | 'dislike' | 'save' | 'render' | 'wear' | 'shop_click' | 'purchase';

export const productToItem = (p: Product): Item => ({
  id: p.id,
  name: p.name,
  slot: p.category,
  imageUrl: p.imageUrl ?? undefined,
  color: p.colorHex,
  colorName: p.colorName ?? undefined,
  style: p.style ?? 'any',
  rarity: Math.max(0, Math.min(2, p.rarity)) as Rarity,
  price: p.price ?? undefined,
  currency: p.currency,
  store: p.store ?? undefined,
  brand: p.brand ?? undefined,
  productUrl: p.url ?? undefined,
  sizes: p.sizes,
  source: p.source,
  verifiedAt: p.verifiedAt ?? undefined,
  pattern: 'Solid',
  wears: 0,
  owned: false,
});

export const api = {
  createSession: () => json<{ token: string; sessionId: string }>('/api/session', { method: 'POST' }),
  getState: () => json<RemoteState>('/api/me/state'),
  putState: (s: { items: Item[]; outfits: Outfit[]; preferences: Preferences }) => json<RemoteState>('/api/me/state', withBody('PUT', s)),
  putItem: (i: Item) => json<Item>(`/api/wardrobe/${enc(i.id)}`, withBody('PUT', i)),
  deleteItem: (id: string) => json(`/api/wardrobe/${enc(id)}`, { method: 'DELETE' }),
  putOutfit: (o: Outfit) => json<Outfit>(`/api/outfits/${enc(o.id)}`, withBody('PUT', o)),
  deleteOutfit: (id: string) => json(`/api/outfits/${enc(id)}`, { method: 'DELETE' }),
  putPreferences: (p: Preferences) => json<Preferences>('/api/me/preferences', withBody('PUT', p)),
  feedback: (itemId: string, kind: FeedbackKind, weight?: number) => json('/api/feedback', withBody('POST', { itemId, kind, weight })),
  catalog: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
    return json<CatalogResult>(`/api/catalog?${qs}`);
  },
  unlockCredits: () => json<{ style: StyleCredits; charged: false }>('/api/credits/unlock', { method: 'POST' }),
  forgetPhotos: () => json<{ uploads: number; renders: number }>('/api/me/photos', { method: 'DELETE' }),
};
