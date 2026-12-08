/**
 * Try-on client. The browser only talks to OUR backend (server/index.mjs),
 * which holds the Clothsy API key and calls https://api.clothsyai.fabricvton.com.
 *
 * Mock mode (default) simulates a render so the UI works without credits.
 * Set VITE_TRYON_MOCK=false in .env.local to use the real backend.
 */
// Mock unless the server says a Clothsy key is configured (see setLiveTryOn), or forced via env.
export let USE_MOCK = true;
export const setLiveTryOn = (live: boolean) => {
  USE_MOCK = import.meta.env.VITE_TRYON_MOCK === 'true' || (!live && import.meta.env.VITE_TRYON_MOCK !== 'false');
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
  failed: 'Clothsy could not finish this garment. You can try again.',
  timeout: 'The result is taking longer than expected. Retry to check the same job.',
  expired: 'A try-on image expired. Try again to refresh it.',
  unavailable: 'Live try-on is temporarily unavailable.',
  daily_limit: 'The shared demo has reached its try-on limit for today.',
  network: "Couldn't reach the try-on service. Is the server running (npm run server)?",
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
  applied: string[];
  cached: boolean;
  expires: number;
}

import { garmentUploadBlob } from '../lib/imaging';
import { apiUrl } from './base';
import { imageDigest } from '../lib/imaging';

const TTL = 23 * 3600e3;
type Cached<T> = { value: T; expires: number };
const uploads = new Map<string, Cached<string>>();
const renders = new Map<string, Cached<string>>();
const jobs = new Map<string, Cached<{ key: string; id?: string }>>();

export function clearTryOnCache() {
  uploads.clear();
  renders.clear();
  jobs.clear();
}

function prune<T>(cache: Map<string, Cached<T>>) {
  for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key);
  while (cache.size > 64) cache.delete(cache.keys().next().value!);
}

function expiry(value?: string) {
  const parsed = value && Date.parse(value);
  return Math.min(parsed || Infinity, Date.now() + TTL);
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted();
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});

async function api<T>(path: string, signal: AbortSignal, init?: RequestInit, retry = false): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch(apiUrl(path), { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]) });
    } catch {
      signal.throwIfAborted();
    }
    if (retry && attempt < 2 && (!response || [429, 500, 502, 503, 504].includes(response.status))) {
      const after = response?.headers.get('retry-after');
      const delay = after && !Number.isNaN(Number(after)) ? Number(after) * 1000 : after ? Date.parse(after) - Date.now() : NaN;
      if (delay > 10_000) throw new TryOnError('rate_limited');
      await sleep(Number.isFinite(delay) ? Math.max(500, delay) : 750 * (attempt + 1), signal);
      continue;
    }
    if (!response) throw new TryOnError('network');
    const body = await response.json().catch(() => null);
    signal.throwIfAborted();
    if (!response.ok) throw new TryOnError(body?.error?.code ?? 'network', body?.error?.message);
    if (!body || typeof body !== 'object') throw new TryOnError('unavailable');
    return body as T;
  }
}

async function upload(key: string, path: string, image: Blob, signal: AbortSignal) {
  const hit = uploads.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const form = new FormData();
  form.append('image', image, image.type === 'image/png' ? 'image.png' : 'image.jpg');
  const result = await api<{ id: string; expiresAt?: string }>(path, signal, { method: 'POST', body: form }, true);
  if (typeof result.id !== 'string' || !result.id) throw new TryOnError('unavailable');
  uploads.set(key, { value: result.id, expires: expiry(result.expiresAt) });
  return result.id;
}

// Past this, the progress line says the render is slower than usual. Clothsy says most
// results take under 30 s; a two-piece outfit is two renders back to back.
const SLOW_AFTER_MS = 30_000;

export async function requestTryOn(
  req: TryOnRequest,
  signal: AbortSignal,
  onStep: (label: string) => void,
  demo: boolean,
  onPartial?: (url: string) => void,
): Promise<TryOnResult> {
  if (demo) {
    onStep('Preparing simulated preview…');
    await sleep(700, signal);
    return { url: SIMULATED, applied: [], cached: false, expires: Date.now() + TTL };
  }
  if (!req.photo) throw new TryOnError('no_photo');
  const garments = req.garments.filter((g): g is Garment & { imageUrl: string } => !!g.imageUrl);
  if (!garments.length) throw new TryOnError('no_garment_image');
  prune(uploads); prune(renders); prune(jobs);

  const started = Date.now();
  const say = (label: string) => {
    const seconds = Math.round((Date.now() - started) / 1000);
    onStep(`${Date.now() - started > SLOW_AFTER_MS ? 'Taking longer than usual. ' : ''}${label} · ${seconds}s`);
  };

  const photoKey = 'person:' + await imageDigest(req.photo);
  // Start every upload now, in parallel (all free), instead of one by one inside the loop.
  const personId = upload(photoKey, '/api/person-image', req.photo, signal);
  personId.catch(() => {}); // awaited below if the first layer needs it
  const garmentKeys = await Promise.all(garments.map(async (g) => 'garment:' + await imageDigest(g.imageUrl)));
  const garmentIds = garments.map((g, i) => {
    const needsUpload = g.imageUrl.startsWith('data:') || new URL(g.imageUrl, document.baseURI).origin === location.origin;
    if (!needsUpload) return null;
    const id = (async () => upload(garmentKeys[i], '/api/image', await garmentUploadBlob(g.imageUrl), signal))();
    id.catch(() => {});
    return id;
  });
  let chain = photoKey;
  let current: Cached<string> | undefined;
  let allCached = true;
  for (const [index, g] of garments.entries()) {
    signal.throwIfAborted();
    const label = `${g.title} (${index + 1}/${garments.length})`;
    say(`Preparing ${label}`);
    const garmentKey = garmentKeys[index];
    chain += '|' + garmentKey + '|' + JSON.stringify(g.title);
    const hit = renders.get(chain);
    if (hit && hit.expires > Date.now()) {
      current = hit;
      continue;
    }

    allCached = false;
    const input = { consent: true, title: g.title };
    const job = jobs.get(chain)?.value ?? { key: crypto.randomUUID() };
    jobs.set(chain, { value: job, expires: Date.now() + TTL });
    try {
      if (!job.id) {
        const person = current ? { personImageUrl: current.value } : { personImageId: await personId };
        // Bundled/scanned images were uploaded above; web images go to Clothsy as public URLs.
        const garmentId = garmentIds[index];
        const garment = garmentId ? { garmentImageId: await garmentId } : { garmentImageUrl: g.imageUrl };
        say(`Submitting ${label}`);
        const created = await api<{ id: string }>('/api/try-on', signal, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': job.key },
          body: JSON.stringify({ ...input, ...person, ...garment }),
        }, true); // retry START_FAILED / 5xx / 429 with the same Idempotency-Key: never charged twice
        if (typeof created.id !== 'string' || !/^[\w-]+$/.test(created.id)) throw new TryOnError('unavailable');
        job.id = created.id;
      }
      const deadline = Date.now() + 200_000;
      let finished = false;
      // First check soon, then every 2 s (well inside Clothsy's polling limits).
      for (let poll = 0; Date.now() < deadline; poll++) {
        say(`Fitting ${label}`);
        await sleep(poll === 0 ? 1500 : 2000, signal);
        const status = await api<{ status: string; resultUrl?: string; expiresAt?: string; message?: string }>(
          `/api/try-on/${job.id}`, signal, undefined, true,
        );
        if (status.status === 'failed') throw new TryOnError('failed', status.message);
        if (status.status === 'success' && status.resultUrl && /^https:\/\//.test(status.resultUrl)) {
          current = { value: status.resultUrl, expires: expiry(status.expiresAt) };
          renders.set(chain, current);
          jobs.delete(chain);
          finished = true;
          // Show this layer right away while the next one renders.
          if (index < garments.length - 1) onPartial?.(current.value);
          break;
        }
        if (status.status !== 'pending' && status.status !== 'processing') throw new TryOnError('unavailable');
      }
      if (!finished) throw new TryOnError('timeout');
    } catch (error) {
      if (error instanceof TryOnError && ['failed', 'invalid_image_id', 'expired', 'not_found'].includes(error.code)) {
        jobs.delete(chain);
        if (error.code !== 'failed') {
          uploads.delete(photoKey);
          uploads.delete(garmentKey);
          renders.clear();
        }
      }
      throw error;
    }
  }
  return { url: current!.value, applied: garments.map((g) => g.title), cached: allCached, expires: current!.expires };
}
