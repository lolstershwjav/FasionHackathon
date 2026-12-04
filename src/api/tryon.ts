/**
 * Try-on client. The browser only talks to OUR backend (server/index.mjs),
 * which holds the Clothsy API key and calls https://api.clothsyai.fabricvton.com.
 *
 * Mock mode (default) simulates a render so the UI works without credits.
 * Set VITE_TRYON_MOCK=false in .env.local to use the real backend.
 */
// Mock unless the server says a Clothsy key is configured (see setLiveTryOn), or forced via env.
export let USE_MOCK = import.meta.env.VITE_TRYON_MOCK !== 'false';
export const setLiveTryOn = (live: boolean) => {
  if (import.meta.env.VITE_TRYON_MOCK !== 'true') USE_MOCK = !live;
};

export const SIMULATED = 'simulated';

export class TryOnError extends Error {
  constructor(public code: string, message?: string) {
    super(message ?? code);
  }
}

// Clothsy error codes (lower-cased by our proxy) -> friendly copy.
const FRIENDLY: Record<string, string> = {
  person_photo_rejected: "We couldn't use that photo. Try a clear, front-facing, well-lit full-body shot of one adult.",
  image_rejected: "We couldn't use that image. Try a clearer JPEG or PNG.",
  garment_rejected: "This item can't be tried on virtually. The instant preview still works.",
  image_too_large: 'That photo is over 4 MB. Try a smaller JPEG or PNG (about 1600 px is plenty).',
  unsupported_image: 'Only JPEG and PNG images work.',
  image_download_failed: "The garment image couldn't be downloaded. It needs a public HTTPS link.",
  invalid_image_url: 'The garment image link is not a valid public HTTPS URL.',
  invalid_image_id: 'Your uploaded photo expired (they last 24 hours). Add it again.',
  rate_limited: 'Lots of try-ons right now. Give it a few seconds and tap again.',
  insufficient_credits: "You're out of try-on credits. The instant preview still works.",
  invalid_api_key: 'The server API key is missing or wrong. Check CLOTHSY_API_KEY.',
  consent_required: 'Confirm consent before rendering.',
  no_photo: 'Add your photo first (tap the camera on the photo).',
  no_garment_image: 'None of these items has a garment image yet, so they can only be previewed.',
  failed: "The render didn't finish. No credit was used, so feel free to try again.",
  network: "Couldn't reach the try-on service. Is the server running (npm run server)?",
  tryon_disabled: 'Real try-ons are off on this server (no Clothsy key). The instant preview still works.',
};

export function friendlyError(e: unknown): string {
  if (e instanceof TryOnError) return FRIENDLY[e.code] ?? e.message;
  return FRIENDLY.network;
}

export interface Garment {
  id: string;
  imageUrl?: string; // public HTTPS cutout
  title: string;
}

export interface TryOnRequest {
  photo: Blob | null; // the user's photo (JPEG/PNG, < 4 MB)
  garments: Garment[]; // applied in order: top first, then bottom
}

export interface TryOnResult {
  url: string;
  applied: string[]; // ids of garments actually rendered
  cached: boolean;
}

let cachedPerson: { blob: Blob; id: string; expires: number } | null = null;

// Each finished render costs a credit, so remember them (results last 24 h).
// Key: photo + chain of garment ids so far. Re-rendering a look, or a look that
// shares the same top, reuses the earlier step for free.
const renderCache = new Map<string, { url: string; expires: number }>();
const photoKeys = new WeakMap<Blob, string>();
const photoKey = (b: Blob) => {
  let k = photoKeys.get(b);
  if (!k) photoKeys.set(b, (k = crypto.randomUUID()));
  return k;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(path, init);
  } catch {
    throw new TryOnError('network');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new TryOnError(body?.error?.code ?? 'network', body?.error?.message);
  return body as T;
}

import { garmentUploadBlob } from '../lib/imaging';
import { apiFetch } from './base';

// Scanned garments live on this device as data URLs. Clothsy needs a public URL or
// an uploaded image id, so we upload the cutout (free) and reuse the id for 23 h.
const garmentIds = new Map<string, { src: string; id: string; expires: number }>();
async function garmentRef(g: Garment): Promise<{ garmentImageId?: string; garmentImageUrl?: string }> {
  if (!g.imageUrl!.startsWith('data:')) return { garmentImageUrl: g.imageUrl };
  const hit = garmentIds.get(g.id);
  if (hit && hit.src === g.imageUrl && hit.expires > Date.now()) return { garmentImageId: hit.id };
  const form = new FormData();
  form.append('image', await garmentUploadBlob(g.imageUrl!), `${g.id}.jpg`);
  const { id } = await api<{ id: string }>('/api/image', { method: 'POST', body: form });
  garmentIds.set(g.id, { src: g.imageUrl!, id, expires: Date.now() + 23 * 3600e3 });
  return { garmentImageId: id };
}

/** Upload the person photo once; the returned id lasts 24 hours. Uploads are free. */
async function personImageId(photo: Blob): Promise<string> {
  if (cachedPerson && cachedPerson.blob === photo && cachedPerson.expires > Date.now()) return cachedPerson.id;
  const form = new FormData();
  form.append('image', photo);
  const { id } = await api<{ id: string }>('/api/person-image', { method: 'POST', body: form });
  cachedPerson = { blob: photo, id, expires: Date.now() + 23 * 3600e3 };
  return id;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tryOnOnce(person: { id?: string; url?: string }, g: Garment): Promise<string> {
  const { id } = await api<{ id: string }>('/api/try-on', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      personImageId: person.id,
      personImageUrl: person.url,
      ...(await garmentRef(g)),
      title: g.title,
      consent: true, // given in the consent dialog, which also confirms...
      adult: true, // ...the person in the photo is an adult
    }),
  });
  // Docs: most results are ready in under 30 s; poll every 2-3 s, give up after a few minutes.
  for (let i = 0; i < 80; i++) {
    await sleep(2500);
    const t = await api<{ status: string; resultUrl?: string; message?: string }>(`/api/try-on/${id}`);
    if (t.status === 'success' && t.resultUrl) return t.resultUrl;
    if (t.status === 'failed') throw new TryOnError('failed', t.message);
  }
  throw new TryOnError('failed');
}

/**
 * Render a full look by chaining: the first garment goes on the user's photo,
 * each next garment goes on the previous result. One credit per step; cached steps are free.
 */
export async function requestTryOn(
  req: TryOnRequest,
  onStep?: (done: number, total: number) => void,
): Promise<TryOnResult> {
  const garments = req.garments.filter((g) => !!g.imageUrl);
  if (USE_MOCK) {
    for (let i = 0; i < Math.max(1, garments.length); i++) {
      onStep?.(i, Math.max(1, garments.length));
      await sleep(1200);
    }
    return { url: SIMULATED, applied: garments.map((g) => g.id), cached: false };
  }
  if (!req.photo) throw new TryOnError('no_photo');
  if (!garments.length) throw new TryOnError('no_garment_image');

  let key = photoKey(req.photo);
  let current: { id?: string; url?: string } | null = null;
  let allCached = true;
  for (let i = 0; i < garments.length; i++) {
    onStep?.(i, garments.length);
    key += `|${garments[i].id}`;
    const hit = renderCache.get(key);
    if (hit && hit.expires > Date.now()) {
      current = { url: hit.url };
      continue;
    }
    allCached = false;
    const person = current ?? { id: await personImageId(req.photo) };
    const url = await tryOnOnce(person, garments[i]);
    renderCache.set(key, { url, expires: Date.now() + 23 * 3600e3 });
    current = { url };
  }
  return { url: current!.url!, applied: garments.map((g) => g.id), cached: allCached };
}
