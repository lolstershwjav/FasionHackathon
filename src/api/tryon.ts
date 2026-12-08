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
// Object URLs of simulated composites on the user's photo (shown like a render, labelled as simulated).
const simulatedUrls = new Set<string>();
export const isSimulated = (url: string | null | undefined) => !!url && (url === SIMULATED || simulatedUrls.has(url));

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
  slot?: 'top' | 'bottom';
  color?: string; // used by the simulated preview when there is no image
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


import { compressPhoto, garmentUploadBlob, imageDigest, simulateTryOn } from '../lib/imaging';
import { clearRenders, loadRender, renderUrl, RENDER_TTL_MS, saveRender } from '../lib/renderCache';
import { apiUrl } from './base';

const TTL = 23 * 3600e3;
type Cached<T> = { value: T; expires: number };
// Upload ids (free on Clothsy, valid 24 h). Promises, so a background pre-upload and a render share one request.
const uploads = new Map<string, Cached<Promise<string>>>();
// Provider result URLs per stage chain, usable as the person image of the next stage while they last.
const stageUrls = new Map<string, Cached<string>>();
const jobs = new Map<string, Cached<{ key: string; id?: string }>>();
const blobDigests = new WeakMap<Blob, Promise<string>>();
const textDigests = new Map<string, Promise<string>>();

/** Forget this tab's provider ids and URLs. `saved` also wipes renders kept on this device. */
export function clearTryOnCache(saved = false) {
  uploads.clear();
  stageUrls.clear();
  jobs.clear();
  if (saved) void clearRenders();
}

function prune<T>(cache: Map<string, Cached<T>>) {
  for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key);
  while (cache.size > 64) cache.delete(cache.keys().next().value!);
}

function expiry(value?: string) {
  const parsed = value && Date.parse(value);
  return Math.min(parsed || Infinity, Date.now() + TTL);
}

function digest(image: Blob | string) {
  if (typeof image !== 'string') {
    let hit = blobDigests.get(image);
    if (!hit) blobDigests.set(image, hit = imageDigest(image));
    return hit;
  }
  let hit = textDigests.get(image);
  if (!hit) {
    if (textDigests.size > 200) textDigests.clear();
    textDigests.set(image, hit = imageDigest(image));
  }
  return hit;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted();
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});

/** Wait for a shared promise, but give up (without cancelling it) when this caller is aborted. */
const until = <T,>(promise: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
  signal.throwIfAborted();
  const abort = () => reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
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

/** Upload once per content key; concurrent callers share the request. Preparing the bytes is part of it. */
function upload(key: string, path: string, image: () => Promise<Blob>, signal: AbortSignal) {
  prune(uploads);
  let hit = uploads.get(key);
  if (!hit) {
    const value = (async () => {
      const blob = await image();
      const form = new FormData();
      form.append('image', blob, blob.type === 'image/png' ? 'image.png' : 'image.jpg');
      // Shared by several callers, so it only stops on its own timeout.
      const result = await api<{ id: string; expiresAt?: string }>(path, AbortSignal.timeout(60_000), { method: 'POST', body: form }, true);
      if (typeof result.id !== 'string' || !result.id) throw new TryOnError('unavailable');
      const entry = uploads.get(key);
      if (entry) entry.expires = expiry(result.expiresAt);
      return result.id;
    })();
    hit = { value, expires: Date.now() + TTL };
    uploads.set(key, hit);
    value.catch(() => { if (uploads.get(key) === hit) uploads.delete(key); });
  }
  return until(hit.value, signal);
}

type Ready = Garment & { imageUrl: string };
const withImages = (garments: Garment[]) => garments.filter((g): g is Ready => !!g.imageUrl);
const needsUpload = (url: string) => url.startsWith('data:') || new URL(url, document.baseURI).origin === location.origin;

async function chainKeys(photo: Blob, garments: Ready[]) {
  let chain = 'person:' + await digest(photo);
  const keys: string[] = [];
  for (const g of garments) keys.push(chain += '|garment:' + await digest(g.imageUrl));
  return keys;
}

function garmentRef(g: Ready, signal: AbortSignal) {
  return needsUpload(g.imageUrl)
    ? digest(g.imageUrl).then(async (d) => ({ garmentImageId: await upload('garment:' + d, '/api/image', () => garmentUploadBlob(g.imageUrl), signal) }))
    : Promise.resolve({ garmentImageUrl: g.imageUrl });
}

/**
 * Background preprocessing for the current outfit, run while the user is still choosing:
 * hashes the inputs, flattens and uploads garment images (free), and — only after consent — the person photo.
 * Clicking "Try this look" then goes straight to the paid stage. Never charges a credit; errors are ignored.
 */
export async function warmTryOn(photo: Blob | null, garments: Garment[], consented: boolean) {
  if (USE_MOCK) return;
  const signal = AbortSignal.timeout(60_000);
  const ready = withImages(garments);
  const tasks: Promise<unknown>[] = ready.map((g) => garmentRef(g, signal));
  if (photo && consented) {
    tasks.push(digest(photo).then((d) => upload('person:' + d, '/api/person-image', async () => photo, signal)));
    if (ready.length) tasks.push(chainKeys(photo, ready));
  }
  await Promise.allSettled(tasks);
}

/** A render of exactly this photo + outfit already saved on this device, if any. Free and instant. */
export async function findSavedRender(photo: Blob | null, garments: Garment[]): Promise<TryOnResult | null> {
  const ready = withImages(garments);
  if (!photo || !ready.length) return null;
  const keys = await chainKeys(photo, ready);
  const key = keys[keys.length - 1];
  const saved = await loadRender(key);
  return saved ? { url: renderUrl(key, saved.blob), applied: saved.applied, cached: true, expires: saved.savedAt + RENDER_TTL_MS } : null;
}

/** Keep a copy of a finished stage on this device. Runs in the background; failures only lose the copy. */
function keepRender(key: string, handle: string, applied: string[]) {
  void (async () => {
    const r = await fetch(apiUrl(`/api/try-on/${handle}/image`), { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) return;
    const blob = await r.blob();
    if (/^image\//.test(blob.type)) await saveRender(key, { blob, savedAt: Date.now(), applied });
  })().catch(() => {});
}

export async function requestTryOn(
  req: TryOnRequest,
  signal: AbortSignal,
  onStep: (label: string) => void,
  demo: boolean,
  onPartial?: (url: string, applied: string[]) => void,
): Promise<TryOnResult> {
  if (demo) {
    onStep('Preparing simulated preview…');
    if (req.photo && req.garments.length) {
      const blob = await simulateTryOn(req.photo, req.garments.map((g) => ({
        slot: g.slot ?? 'top', imageUrl: g.imageUrl, color: g.color, skirt: /skirt/i.test(g.title),
      })));
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      simulatedUrls.add(url);
      return { url, applied: req.garments.map((g) => g.title), cached: false, expires: Date.now() + TTL };
    }
    await sleep(700, signal);
    return { url: SIMULATED, applied: [], cached: false, expires: Date.now() + TTL };
  }
  if (!req.photo) throw new TryOnError('no_photo');
  const photo = req.photo;
  const garments = withImages(req.garments);
  if (!garments.length) throw new TryOnError('no_garment_image');
  prune(stageUrls); prune(jobs);

  const keys = await chainKeys(photo, garments);
  const titles = garments.map((g) => g.title);

  // Resume from the deepest stage we already have: a live provider URL or a render saved on this device.
  let start = 0;
  let prev: { url?: string; blob?: Blob; expires: number } | null = null;
  for (let i = keys.length - 1; i >= 0 && !prev; i--) {
    const live = stageUrls.get(keys[i]);
    const saved = await loadRender(keys[i]);
    if (live && live.expires > Date.now()) prev = { url: live.value, blob: saved?.blob, expires: live.expires };
    else if (saved) prev = { blob: saved.blob, expires: saved.savedAt + RENDER_TTL_MS };
    if (prev) start = i + 1;
  }
  if (prev && start === keys.length) {
    const key = keys[keys.length - 1];
    return { url: prev.blob ? renderUrl(key, prev.blob) : prev.url!, applied: titles, cached: true, expires: prev.expires };
  }
  if (prev && start > 0) onPartial?.(prev.blob ? renderUrl(keys[start - 1], prev.blob) : prev.url!, titles.slice(0, start));

  let current: Cached<string> | undefined;
  for (let index = start; index < garments.length; index++) {
    const g = garments[index];
    const key = keys[index];
    signal.throwIfAborted();
    const label = `${g.title} (${index + 1}/${garments.length})`;
    onStep(`Preparing ${label}`);
    const job = jobs.get(key)?.value ?? { key: crypto.randomUUID() };
    jobs.set(key, { value: job, expires: Date.now() + TTL });
    try {
      if (!job.id) {
        const before: { url?: string; blob?: Blob } | null = index > 0 ? (current ? { url: current.value } : prev) : null;
        const [person, garment] = await Promise.all([
          !before ? digest(photo).then(async (d) => ({ personImageId: await upload('person:' + d, '/api/person-image', async () => photo, signal) }))
            : before.url ? Promise.resolve({ personImageUrl: before.url })
              // Saved stage whose provider link expired: upload our copy (free) instead of re-rendering it.
              : upload('stage:' + keys[index - 1], '/api/image',
                async () => /^image\/(jpeg|png)$/.test(before.blob!.type) ? before.blob! : compressPhoto(before.blob!), signal)
                .then((personImageId) => ({ personImageId })),
          garmentRef(g, signal),
        ]);
        onStep(`Submitting ${label}`);
        const created = await api<{ id: string }>('/api/try-on', signal, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': job.key },
          body: JSON.stringify({ consent: true, title: g.title, ...person, ...garment }),
        });
        if (typeof created.id !== 'string' || !/^[\w-]+$/.test(created.id)) throw new TryOnError('unavailable');
        job.id = created.id;
      }
      onStep(`Fitting ${label}`);
      const deadline = Date.now() + 200_000;
      let finished = false;
      // Poll sooner at first, then settle at 2 s (the backend allows 60 polls a minute).
      for (let attempt = 0; Date.now() < deadline; attempt++) {
        await sleep(attempt === 0 ? 1200 : 2000, signal);
        const status = await api<{ status: string; resultUrl?: string; expiresAt?: string; message?: string }>(
          `/api/try-on/${job.id}`, signal, undefined, true,
        );
        if (status.status === 'failed') throw new TryOnError('failed', status.message);
        if (status.status === 'success' && status.resultUrl && /^https:\/\//.test(status.resultUrl)) {
          current = { value: status.resultUrl, expires: expiry(status.expiresAt) };
          stageUrls.set(key, current);
          jobs.delete(key);
          keepRender(key, job.id, titles.slice(0, index + 1));
          if (index < garments.length - 1) onPartial?.(current.value, titles.slice(0, index + 1));
          finished = true;
          break;
        }
        if (status.status !== 'pending' && status.status !== 'processing') throw new TryOnError('unavailable');
      }
      if (!finished) throw new TryOnError('timeout');
    } catch (error) {
      if (error instanceof TryOnError && ['failed', 'invalid_image_id', 'expired', 'not_found'].includes(error.code)) {
        jobs.delete(key);
        if (error.code !== 'failed') {
          uploads.clear();
          stageUrls.clear();
        }
      }
      throw error;
    }
  }
  return { url: current!.value, applied: titles, cached: false, expires: current!.expires };
}
