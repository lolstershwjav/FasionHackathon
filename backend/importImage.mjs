// GET /api/import-image?url=<image or product page link>
//
// Fetches a clothing image from the web on the server, so the browser can read
// its pixels for auto-tagging (most sites don't allow that cross-origin).
// If the link is a product page, it uses the page's og:image / twitter:image.
//
// Responds with the image bytes plus two headers:
//   X-Image-Url   the final image URL (URI-encoded), saved on the item
//   X-Page-Title  the page or image title (URI-encoded), used as the item name
//
// Safety: only http(s); hosts that resolve to private, loopback or link-local
// addresses are refused (checked again on every redirect); size and time
// limits apply. A determined DNS-rebinding attack could still slip past the
// lookup check, so put this behind auth before deploying publicly.
import { lookup } from 'node:dns/promises';
import net from 'node:net';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;
const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|avif)$/i;

export class ImportError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function isPrivateIPv4(ip) {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function isPrivateIP(ip) {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIPv4(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || /^fe[89ab]/.test(v);
}

async function assertPublicHost(url) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ImportError('invalid_url');
  if (url.username || url.password) throw new ImportError('invalid_url');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new ImportError('fetch_failed', 502);
  if (addrs.some((a) => isPrivateIP(a.address))) throw new ImportError('blocked_host', 403);
}

/** fetch() that re-checks the host on every redirect hop. */
export async function safeFetch(rawUrl) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FitLocker/0.1; +image-import)',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,text/html;q=0.8,*/*;q=0.5',
      },
    }).catch(() => {
      throw new ImportError('fetch_failed', 502);
    });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok) throw new ImportError('fetch_failed', 502);
    return { res, url };
  }
  throw new ImportError('fetch_failed', 502);
}

export async function readLimited(res, limit) {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > limit) throw new ImportError('too_large', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > limit) throw new ImportError('too_large', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export const decodeEntities = (s) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

export function metaContent(html, names) {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${name}["']`,
      'i',
    );
    const m = html.match(re);
    if (m) return decodeEntities(m[1] ?? m[2]).trim();
  }
  return null;
}

function titleFromFileName(url) {
  const file = decodeURIComponent(url.pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '');
  return file.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function importImage(rawUrl) {
  if (!rawUrl || rawUrl.length > 2048) throw new ImportError('invalid_url');
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ImportError('invalid_url');
  }

  let { res, url } = await safeFetch(parsed.href);
  let type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  let title = null;

  if (type === 'text/html' || type === 'application/xhtml+xml') {
    const html = (await readLimited(res, MAX_HTML_BYTES)).toString('utf8');
    title = metaContent(html, ['og:title', 'twitter:title']) ?? decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '').trim();
    const img = metaContent(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
    if (!img) throw new ImportError('no_image_on_page', 422);
    ({ res, url } = await safeFetch(new URL(img, url).href));
    type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  }

  if (!IMAGE_TYPES.test(type)) throw new ImportError('not_an_image', 415);
  const bytes = await readLimited(res, MAX_IMAGE_BYTES);
  return { bytes, type, imageUrl: url.href, title: title || titleFromFileName(url) };
}

/** Node / connect handler. Works in Vite dev middleware and server/index.mjs. */
export async function handleImportImage(req, res) {
  const json = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') return json(405, { error: { code: 'method_not_allowed' } });
  try {
    const target = new URL(req.url ?? '', 'http://localhost').searchParams.get('url');
    const { bytes, type, imageUrl, title } = await importImage(target);
    res.statusCode = 200;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Image-Url', encodeURIComponent(imageUrl));
    res.setHeader('X-Page-Title', encodeURIComponent(title.slice(0, 200)));
    res.end(bytes);
  } catch (e) {
    if (e instanceof ImportError) return json(e.status, { error: { code: e.code } });
    return json(502, { error: { code: 'fetch_failed' } });
  }
}
