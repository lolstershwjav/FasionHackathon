/**
 * Add clothes from the internet: turn a pasted or dragged link (an image URL
 * or a shop's product page) into image bytes the Scan tab can tag.
 *
 * Goes through our backend (/api/import-image) because most sites don't let
 * the browser read their images' pixels. Falls back to a direct browser fetch
 * when the backend isn't running and the site allows it.
 */
import { apiUrl, HAS_API } from './base';

export interface ImportedImage {
  blob: Blob;
  imageUrl: string; // public link to the image, kept on the item (Clothsy needs one)
  title: string; // page or file title, used to name and tag the item
}

const FRIENDLY: Record<string, string> = {
  invalid_url: "That doesn't look like a web link. Paste one that starts with https://",
  blocked_host: "That link points to a private network address, so it can't be imported.",
  not_an_image: "That link isn't an image. Try right-clicking the photo and choosing 'Copy image address'.",
  no_image_on_page: "Couldn't find a product photo on that page. Try copying the image address instead.",
  too_large: 'That image is over 8 MB. Try a smaller one.',
  fetch_failed: "Couldn't download that link. The site may block downloads; try copying the image address.",
};

export class ImportError extends Error {
  constructor(public code: string) {
    super(FRIENDLY[code] ?? FRIENDLY.fetch_failed);
  }
}

/** Accepts "www.shop.com/x" or "https://..." and returns a normalized https/http URL. */
export function normalizeLink(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Pulls the first usable link out of a drag-and-drop from another tab or site. */
export function linkFromDrop(data: DataTransfer): string | null {
  const html = data.getData('text/html');
  const imgSrc = html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
  const uriList = data.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#'));
  for (const candidate of [imgSrc, uriList, data.getData('text/plain')]) {
    const link = candidate && !candidate.startsWith('data:') ? normalizeLink(candidate) : null;
    if (link) return link;
  }
  return null;
}

export async function importFromLink(link: string): Promise<ImportedImage> {
  const url = normalizeLink(link);
  if (!url) throw new ImportError('invalid_url');

  let res: Response | null = null;
  if (HAS_API) {
    try {
      res = await fetch(apiUrl(`/api/import-image?url=${encodeURIComponent(url)}`));
    } catch {
      res = null;
    }
  }

  if (res && res.ok && (res.headers.get('content-type') ?? '').startsWith('image/')) {
    const decode = (h: string) => decodeURIComponent(res!.headers.get(h) ?? '');
    return { blob: await res.blob(), imageUrl: decode('X-Image-Url') || url, title: decode('X-Page-Title') };
  }
  if (res && res.status !== 404 && res.status !== 502 && res.status < 500) {
    const body = await res.json().catch(() => ({}));
    throw new ImportError(body?.error?.code ?? 'fetch_failed');
  }

  // Backend missing or upstream failed: try the browser directly (works for
  // image hosts that allow cross-origin reads).
  try {
    const direct = await fetch(url, { mode: 'cors', referrerPolicy: 'no-referrer' });
    const blob = await direct.blob();
    if (direct.ok && blob.type.startsWith('image/')) {
      const file = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
      return { blob, imageUrl: url, title: file.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ') };
    }
  } catch {
    /* fall through */
  }
  throw new ImportError(res?.status === 413 ? 'too_large' : 'fetch_failed');
}
