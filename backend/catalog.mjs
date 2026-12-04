// Shopping catalogue: storage, search + filters, and importing real products from shop pages.
//
// Two kinds of product, always labelled:
//   source 'demo'      seed data in catalog/seed.json (made-up stores and prices, no links)
//   source 'verified'  imported from a real product page; price and link were checked at verified_at
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ImportError, decodeEntities, metaContent, readLimited, safeFetch } from './importImage.mjs';
import { now, parse } from './db.mjs';

export const SLOTS = ['top', 'bottom', 'shoes', 'hat', 'bag'];

export const SLOT_WORDS = {
  top: ['shirt', 'tee', 'top', 'tshirt', 't-shirt', 'blouse', 'sweater', 'hoodie', 'knit', 'jacket', 'cardigan', 'polo', 'tank', 'overshirt', 'crewneck', 'sweatshirt'],
  bottom: ['pants', 'jeans', 'trousers', 'bottoms', 'denim', 'shorts', 'skirt', 'chinos', 'leggings', 'joggers', 'cargo'],
  shoes: ['shoes', 'shoe', 'sneakers', 'sneaker', 'runners', 'boots', 'boot', 'loafers', 'heels', 'sandals', 'trainers'],
  hat: ['hat', 'cap', 'beanie', 'head', 'beret', 'bucket'],
  bag: ['bag', 'tote', 'purse', 'backpack', 'crossbody', 'clutch', 'handbag'],
};

// Generic words added to every product's search text ("pants" finds jeans, "jeans" doesn't find chinos).
const CATEGORY_WORDS = { top: ['top', 'shirt'], bottom: ['bottom', 'pants'], shoes: ['shoes', 'shoe'], hat: ['hat', 'headwear'], bag: ['bag'] };

export function slotFromText(text) {
  const words = String(text).toLowerCase().split(/[^a-z-]+/);
  for (const slot of ['bag', 'hat', 'bottom', 'shoes', 'top']) {
    if (words.some((w) => SLOT_WORDS[slot].includes(w))) return slot;
  }
  return null;
}

const COLOR_HEX = {
  black: '#1f1f22', white: '#f3f1ea', cream: '#e8e3d3', ivory: '#efe9d8', grey: '#8a8a8a', gray: '#8a8a8a',
  charcoal: '#3a3a40', silver: '#b8bec6', navy: '#2b3a67', blue: '#4a6d9c', indigo: '#2e4870', denim: '#5577a8',
  green: '#3f6b4a', olive: '#5d6b3c', sage: '#b7c9a8', khaki: '#c2a878', beige: '#d9c7a5', tan: '#b58a5a',
  brown: '#6b4a32', red: '#a33a2c', burgundy: '#7d2e3a', maroon: '#6e2430', pink: '#e3a4b4', purple: '#7a5a9a',
  lilac: '#c9a2e8', orange: '#c4552c', rust: '#b5532c', yellow: '#e0b13b', mustard: '#c9a032', gold: '#c9a646',
};
export function colorHexFromName(name) {
  const words = String(name ?? '').toLowerCase().split(/[^a-z]+/);
  for (const w of words) if (COLOR_HEX[w]) return COLOR_HEX[w];
  return '#9a9a9a';
}

/* ---------------- rows <-> products ---------------- */

const COLUMNS = [
  'id', 'category', 'name', 'image_url', 'price', 'currency', 'brand', 'store', 'url', 'sizes', 'colors', 'color_hex',
  'color_name', 'style', 'rarity', 'available', 'source', 'verified_at', 'search_text', 'updated_at',
];
const UPSERT =
  `INSERT INTO products (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')}) ` +
  `ON CONFLICT (id) DO UPDATE SET ${COLUMNS.slice(1).map((c) => `${c} = excluded.${c}`).join(', ')}`;

export function toProduct(r) {
  return {
    id: r.id,
    category: r.category,
    name: r.name,
    imageUrl: r.image_url ?? null,
    price: r.price == null ? null : Number(r.price),
    currency: r.currency,
    brand: r.brand ?? null,
    store: r.store ?? null,
    url: r.url ?? null,
    sizes: parse(r.sizes, []),
    colors: parse(r.colors, []),
    colorHex: r.color_hex,
    colorName: r.color_name ?? null,
    style: r.style ?? null,
    rarity: Number(r.rarity),
    available: !!Number(r.available),
    source: r.source,
    verifiedAt: r.verified_at ?? null,
  };
}

function toRow(p) {
  const text = [p.name, p.brand, p.store, p.style, p.category, p.colorName, ...(p.colors ?? []), ...(CATEGORY_WORDS[p.category] ?? [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return [
    p.id, p.category, p.name, p.imageUrl ?? null, p.price ?? null, p.currency ?? 'USD', p.brand ?? null, p.store ?? null,
    p.url ?? null, JSON.stringify(p.sizes ?? []), JSON.stringify(p.colors ?? []), p.colorHex ?? colorHexFromName(p.colorName),
    p.colorName ?? null, p.style ?? null, p.rarity ?? 0, p.available === false ? 0 : 1, p.source, p.verifiedAt ?? null, text, now(),
  ];
}

export const upsertProduct = (db, p) => db.run(UPSERT, toRow(p));

/** Loads catalog/seed.json as demo products. Never overwrites a verified product with the same id. */
export async function seedDemoCatalog(db) {
  const seed = JSON.parse(readFileSync(new URL('./catalog/seed.json', import.meta.url), 'utf8'));
  let n = 0;
  for (const p of seed.products) {
    const existing = await db.get('SELECT source FROM products WHERE id = ?', [p.id]);
    if (existing && existing.source !== 'demo') continue;
    await upsertProduct(db, { ...p, source: 'demo', verifiedAt: null });
    n++;
  }
  return n;
}

/* ---------------- search ---------------- */

const list = (v) =>
  String(v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/**
 * params (all optional): q, category, brand, store, color, style (comma lists), minPrice, maxPrice,
 * source ('demo' | 'verified'), sort ('relevance' | 'price-asc' | 'price-desc' | 'newest' | 'name'),
 * limit (1-500, default 50), offset, includeUnavailable ('1').
 */
export async function searchCatalog(db, params = {}) {
  const where = [];
  const args = [];
  if (params.includeUnavailable !== '1') where.push('available = 1');
  for (const word of list(String(params.q ?? '').replace(/\s+/g, ','))) {
    const w = word.replace(/[%_\\]/g, '');
    if (!w) continue;
    where.push('search_text LIKE ?');
    args.push(`%${w}%`);
  }
  const inList = (col, values) => {
    if (!values.length) return;
    where.push(`lower(${col}) IN (${values.map(() => '?').join(', ')})`);
    args.push(...values);
  };
  inList('category', list(params.category));
  inList('brand', list(params.brand));
  inList('store', list(params.store));
  inList('color_name', list(params.color));
  inList('style', list(params.style));
  inList('source', list(params.source));
  const min = Number(params.minPrice);
  const max = Number(params.maxPrice);
  if (params.minPrice != null && params.minPrice !== '' && Number.isFinite(min)) (where.push('price >= ?'), args.push(min));
  if (params.maxPrice != null && params.maxPrice !== '' && Number.isFinite(max)) (where.push('price <= ?'), args.push(max));

  const order = {
    'price-asc': 'price ASC, name ASC',
    'price-desc': 'price DESC, name ASC',
    newest: 'updated_at DESC, name ASC',
    name: 'name ASC',
  }[params.sort] ?? "CASE WHEN source = 'verified' THEN 0 ELSE 1 END, name ASC";
  const limit = Math.min(500, Math.max(1, Number(params.limit) || 50));
  const offset = Math.max(0, Number(params.offset) || 0);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [rows, count, all] = await Promise.all([
    db.all(`SELECT * FROM products ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, [...args, limit, offset]),
    db.get(`SELECT COUNT(*) AS n FROM products ${w}`, args),
    db.all('SELECT category, brand, store, style, color_name, source, verified_at FROM products WHERE available = 1'),
  ]);
  return { items: rows.map(toProduct), total: Number(count.n), limit, offset, facets: facets(all), freshness: freshness(all) };
}

function facets(rows) {
  const uniq = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort();
  return { categories: uniq('category'), brands: uniq('brand'), stores: uniq('store'), styles: uniq('style'), colors: uniq('color_name') };
}

function freshness(rows) {
  const verified = rows.filter((r) => r.source === 'verified').map((r) => r.verified_at).filter(Boolean).sort();
  const demo = rows.filter((r) => r.source === 'demo').length;
  return {
    demo,
    verified: rows.length - demo,
    oldestVerifiedAt: verified[0] ?? null,
    newestVerifiedAt: verified.at(-1) ?? null,
    label: !verified.length
      ? 'Demo catalogue: illustrative prices, no live links'
      : demo
        ? `Mixed: ${verified.length} verified products (checked ${verified[0].slice(0, 10)} to ${verified.at(-1).slice(0, 10)}), ${demo} demo`
        : `Verified products, prices checked ${verified[0].slice(0, 10)} to ${verified.at(-1).slice(0, 10)}`,
  };
}

export async function getProduct(db, id) {
  const r = await db.get('SELECT * FROM products WHERE id = ?', [id]);
  return r ? toProduct(r) : null;
}

/* ---------------- importing real products ---------------- */

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const typeIs = (node, t) => asArray(node?.['@type']).some((x) => String(x).toLowerCase() === t);

function jsonLdNodes(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (n) => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (n && typeof n === 'object') {
          out.push(n);
          if (n['@graph']) walk(n['@graph']);
        }
      };
      walk(JSON.parse(m[1].trim()));
    } catch {
      /* skip broken blocks */
    }
  }
  return out;
}

const imageOf = (v) => {
  const first = asArray(v)[0];
  return typeof first === 'string' ? first : (first?.url ?? first?.contentUrl ?? null);
};

/** Pulls product facts out of a product page (schema.org JSON-LD first, then Open Graph meta tags). */
export function parseProductPage(html, pageUrl) {
  const nodes = jsonLdNodes(html);
  const product = nodes.find((n) => typeIs(n, 'product')) ?? nodes.find((n) => typeIs(n, 'productgroup'));
  const variants = asArray(product?.hasVariant);
  const offers = [...asArray(product?.offers), ...variants.flatMap((v) => asArray(v.offers))];
  const offer = offers.find((o) => o.price != null || o.lowPrice != null) ?? offers[0];

  const rawPrice = offer?.price ?? offer?.lowPrice ?? metaContent(html, ['product:price:amount', 'og:price:amount']);
  const price = rawPrice == null ? null : Number(String(rawPrice).replace(/[^0-9.]/g, ''));
  const brand = product?.brand;
  const sizes = [...new Set([...asArray(product?.size), ...variants.flatMap((v) => asArray(v.size))].map(String))];
  const colors = [...new Set([...asArray(product?.color), ...variants.flatMap((v) => asArray(v.color))].map(String))];
  const availability = offers.map((o) => String(o.availability ?? '')).filter(Boolean);
  const url = new URL(pageUrl);

  const img = imageOf(product?.image) ?? metaContent(html, ['og:image:secure_url', 'og:image', 'twitter:image']);
  return {
    name: decodeEntities(String(product?.name ?? metaContent(html, ['og:title', 'twitter:title']) ?? '')).trim() || null,
    imageUrl: img ? new URL(img, url).href : null,
    price: Number.isFinite(price) && price > 0 ? price : null,
    currency: String(offer?.priceCurrency ?? metaContent(html, ['product:price:currency', 'og:price:currency']) ?? 'USD').toUpperCase(),
    brand: (typeof brand === 'string' ? brand : brand?.name) ?? metaContent(html, ['product:brand', 'og:brand']) ?? null,
    store: metaContent(html, ['og:site_name']) ?? url.hostname.replace(/^www\./, ''),
    sizes,
    colors,
    available: availability.length ? availability.some((a) => /instock|limitedavailability|preorder/i.test(a)) : true,
  };
}

export class CatalogError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function fetchProductPage(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new CatalogError('invalid_url', 400);
  }
  const { res, url } = await safeFetch(parsed.href);
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  if (type !== 'text/html' && type !== 'application/xhtml+xml') throw new CatalogError('not_a_product_page');
  const html = (await readLimited(res, 3 * 1024 * 1024)).toString('utf8');
  return { html, url };
}

/** Fetches a product page and stores it as a verified product. overrides: { category, style, rarity }. */
export async function importProduct(db, rawUrl, overrides = {}) {
  const { html, url } = await fetchProductPage(rawUrl);
  const facts = parseProductPage(html, url.href);
  if (!facts.name) throw new CatalogError('no_product_on_page');
  if (facts.price == null) throw new CatalogError('no_price_on_page');
  const category = SLOTS.includes(overrides.category) ? overrides.category : slotFromText(facts.name);
  if (!category) throw new CatalogError('unknown_category');
  const canonical = `${url.hostname}${url.pathname}`.toLowerCase();
  const product = {
    id: `p-${createHash('sha1').update(canonical).digest('hex').slice(0, 12)}`,
    category,
    ...facts,
    url: url.href,
    colorName: facts.colors[0] ?? null,
    colorHex: colorHexFromName(facts.colors[0] ?? facts.name),
    style: overrides.style ?? null,
    rarity: overrides.rarity ?? (facts.price > 100 ? 2 : facts.price > 50 ? 1 : 0),
    source: 'verified',
    verifiedAt: now(),
  };
  await upsertProduct(db, product);
  return getProduct(db, product.id);
}

/** Re-checks every verified product's page: refreshes price/availability and verified_at. */
export async function verifyCatalog(db) {
  const rows = await db.all("SELECT * FROM products WHERE source = 'verified'");
  const report = [];
  for (const row of rows) {
    const p = toProduct(row);
    try {
      const { html, url } = await fetchProductPage(p.url);
      const facts = parseProductPage(html, url.href);
      if (facts.price == null) throw new CatalogError('no_price_on_page');
      await upsertProduct(db, { ...p, price: facts.price, currency: facts.currency, available: facts.available, verifiedAt: now() });
      report.push({ id: p.id, ok: true, price: facts.price, previousPrice: p.price, available: facts.available });
    } catch (e) {
      // Keep the old verified_at so the freshness label shows it is out of date.
      report.push({ id: p.id, ok: false, error: e instanceof ImportError || e instanceof CatalogError ? e.code : 'fetch_failed' });
    }
  }
  return report;
}
