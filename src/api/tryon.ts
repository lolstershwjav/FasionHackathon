/**
 * Try-on client. The browser only talks to OUR backend (server/index.mjs),
 * which holds the Clothsy API key and calls https://clothsyai.fabricvton.com.
 *
 * Mock mode (default) simulates a render so the UI works without credits.
 * Set VITE_TRYON_MOCK=false in .env.local to use the real backend.
 */
export const USE_MOCK = import.meta.env.VITE_TRYON_MOCK !== 'false';

export const SIMULATED = 'simulated';

export class TryOnError extends Error {
  constructor(public code: string, message?: string) {
    super(message ?? code);
  }
}

// Map API error codes to friendly copy. Align the keys with the codes listed
// in the Clothsy docs (https://clothsyai.fabricvton.com/docs/api).
const FRIENDLY: Record<string, string> = {
  photo_rejected: "We couldn't use that photo. Try a clear, front-facing, well-lit full-body shot.",
  image_too_large: 'That photo is over 4 MB. Try a smaller JPEG or PNG.',
  rate_limited: 'Lots of try-ons right now. Give it a few seconds and tap again.',
  insufficient_credits: "You're out of try-on credits. The instant preview still works.",
  no_photo: 'Add your photo first (tap the camera on the photo).',
  no_garment_image: 'This item has no garment image yet, so it can only be previewed.',
  failed: "The render didn't finish. No credit was used, so feel free to try again.",
  network: "Couldn't reach the try-on service. Check your connection.",
};

export function friendlyError(e: unknown): string {
  if (e instanceof TryOnError) return FRIENDLY[e.code] ?? e.message;
  return FRIENDLY.network;
}

export interface TryOnRequest {
  photo: Blob | null; // the user's photo (JPEG/PNG, < 4 MB)
  garmentImageUrl?: string; // public HTTPS cutout
  garmentTitle: string;
}

let cachedPerson: { blob: Blob; id: string; expires: number } | null = null;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new TryOnError('network');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new TryOnError(body?.error?.code ?? body?.code ?? 'network', body?.error?.message);
  return body as T;
}

/** Upload the person photo once; the returned id lasts 24 hours. */
async function personImageId(photo: Blob): Promise<string> {
  if (cachedPerson && cachedPerson.blob === photo && cachedPerson.expires > Date.now()) return cachedPerson.id;
  const form = new FormData();
  form.append('image', photo);
  const { id } = await api<{ id: string }>('/api/person-image', { method: 'POST', body: form });
  cachedPerson = { blob: photo, id, expires: Date.now() + 23 * 3600e3 };
  return id;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Returns a result image URL (expires after 24 h on Clothsy's side). */
export async function requestTryOn(req: TryOnRequest): Promise<string> {
  if (USE_MOCK) {
    await sleep(1800);
    return SIMULATED;
  }
  if (!req.photo) throw new TryOnError('no_photo');
  if (!req.garmentImageUrl) throw new TryOnError('no_garment_image');

  const person = await personImageId(req.photo);
  const { id } = await api<{ id: string }>('/api/try-on', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      personImageId: person,
      garmentImageUrl: req.garmentImageUrl,
      garmentTitle: req.garmentTitle,
      consent: true,
    }),
  });

  for (let i = 0; i < 60; i++) {
    await sleep(3000);
    const t = await api<{ status: string; resultUrl?: string; error?: { code: string } }>(`/api/try-on/${id}`);
    if (t.status === 'success' && t.resultUrl) return t.resultUrl;
    if (t.status === 'failed') throw new TryOnError(t.error?.code ?? 'failed');
  }
  throw new TryOnError('failed');
}
