// AI features (auto-tagging, stylist, inspiration recreate).
// Provider: Gemini when GEMINI_API_KEY is set (the default stylist), otherwise Claude when ANTHROPIC_API_KEY is set.
// The browser never sees either key.
//
// Token budget, in order of impact:
//  1. Response cache: identical requests (same closet, prompt, weather bucket, image) are answered from memory,
//     and concurrent identical requests share one upstream call.
//  2. Compact prompt: closet ids become short refs (c0, s3…) and items are sent as pipe-separated lines,
//     not JSON. Shop items are filtered by budget and capped. Only the top learned preferences are sent.
//  3. Small images: the browser sends 384 px tagging thumbs and 768 px inspiration photos, and Gemini reads
//     them at low/medium media resolution.
//  4. Short outputs: minimal thinking, capped output tokens and terse reply instructions.
import { createHash } from 'node:crypto';
import { z } from 'zod';

const GEMINI_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.6-flash';
const GEMINI_TAG_MODEL = process.env.GEMINI_TAG_MODEL ?? GEMINI_MODEL;
const CLAUDE_MODEL = process.env.CLAUDE_MODEL ?? 'claude-haiku-5-5';
const CLAUDE_ON = !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

export const aiProvider = () => (GEMINI_KEY ? 'gemini' : CLAUDE_ON ? 'claude' : null);
export const aiEnabled = () => aiProvider() !== null;

const SLOTS = ['top', 'bottom', 'shoes', 'hat', 'bag'];
const fail = (code) => Object.assign(new Error(code), { code });

/* ---------------- Response cache ---------------- */

const CACHE_TTL = Number(process.env.AI_CACHE_TTL_MS) || 6 * 3600e3;
const CACHE_MAX = 500;
const cache = new Map(); // key -> { value, until }
const inflight = new Map(); // key -> Promise
export const aiStats = { calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0 };

const hash = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('base64url');

async function cached(key, run) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) {
    cache.delete(key); // refresh LRU order
    cache.set(key, hit);
    aiStats.cacheHits++;
    return hit.value;
  }
  if (inflight.has(key)) {
    aiStats.cacheHits++;
    return inflight.get(key);
  }
  const pending = run().then((value) => {
    cache.set(key, { value, until: Date.now() + CACHE_TTL });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return value;
  }).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

/* ---------------- Providers ---------------- */

let gemini = null;
let claude = null;

const parseImage = (dataUrl) => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? '');
  if (!m) throw fail('UNSUPPORTED_IMAGE');
  return { mime: m[1], data: m[2] };
};

/**
 * One structured call. `schema` is a zod object used to validate the answer; `jsonSchema` is the same shape
 * as plain JSON Schema (no nulls: optional values use "" so every provider accepts it).
 */
async function ask({ system, text, image, schema, jsonSchema, maxTokens, detail = 'low', tag = false }) {
  aiStats.calls++;
  if (GEMINI_KEY) {
    if (!gemini) {
      const { GoogleGenAI } = await import('@google/genai');
      gemini = new GoogleGenAI({ apiKey: GEMINI_KEY });
    }
    const parts = image ? [{ inlineData: { mimeType: image.mime, data: image.data } }, { text }] : [{ text }];
    const res = await gemini.models.generateContent({
      model: tag ? GEMINI_TAG_MODEL : GEMINI_MODEL,
      contents: [{ role: 'user', parts }],
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json',
        responseJsonSchema: jsonSchema,
        maxOutputTokens: maxTokens,
        temperature: 0.4,
        thinkingConfig: { thinkingLevel: tag ? 'MINIMAL' : 'LOW' },
        ...(image ? { mediaResolution: detail === 'low' ? 'MEDIA_RESOLUTION_LOW' : 'MEDIA_RESOLUTION_MEDIUM' } : {}),
        abortSignal: AbortSignal.timeout(25_000),
      },
    });
    aiStats.inputTokens += res.usageMetadata?.promptTokenCount ?? 0;
    aiStats.outputTokens += (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0);
    if (res.promptFeedback?.blockReason) throw fail('AI_REFUSED');
    let parsed;
    try { parsed = JSON.parse(res.text ?? ''); } catch { throw fail('AI_FAILED'); }
    const out = schema.safeParse(parsed);
    if (!out.success) throw fail('AI_FAILED');
    return out.data;
  }

  if (!claude) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    claude = new Anthropic({ timeout: 25_000, maxRetries: 0 });
  }
  const { betaZodOutputFormat } = await import('@anthropic-ai/sdk/helpers/beta/zod');
  const content = image
    ? [{ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.data } }, { type: 'text', text }]
    : [{ type: 'text', text }];
  const res = await claude.beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: maxTokens,
    output_config: { format: betaZodOutputFormat(schema) },
    // The system prompt is identical on every call, so cache it.
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content }],
  });
  aiStats.inputTokens += res.usage?.input_tokens ?? 0;
  aiStats.outputTokens += res.usage?.output_tokens ?? 0;
  if (res.stop_reason === 'refusal') throw fail('AI_REFUSED');
  if (!res.parsed_output) throw fail('AI_FAILED');
  return res.parsed_output;
}

/* ---------------- Auto-tagging ---------------- */

const PATTERNS = ['Solid', 'Striped', 'Plaid', 'Graphic', 'Floral', 'Patterned', 'Denim wash', 'Textured'];
const SEASONS = ['Spring', 'Summer', 'Fall', 'Winter', 'All year'];
const STYLES = ['streetwear', 'minimal', 'classic', 'sporty', 'formal', 'boho'];

const TagSchema = z.object({
  isClothing: z.boolean(),
  name: z.string(),
  slot: z.enum(SLOTS),
  colorHex: z.string(),
  colorName: z.string(),
  pattern: z.enum(PATTERNS),
  season: z.enum(SEASONS),
  style: z.enum(STYLES),
  warmth: z.number().int(),
});

const str = { type: 'string' };
const enumOf = (values) => ({ type: 'string', enum: values });
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });

const TagJson = object({
  isClothing: { type: 'boolean' }, name: str, slot: enumOf(SLOTS), colorHex: str, colorName: str,
  pattern: enumOf(PATTERNS), season: enumOf(SEASONS), style: enumOf(STYLES), warmth: { type: 'integer' },
});

const TAG_SYSTEM =
  'Tag one clothing item photo for a wardrobe app. ' +
  'slot: top (shirts, sweaters, jackets, dresses), bottom (pants, shorts, skirts), shoes, hat, bag (other accessories). ' +
  'name: 2-4 words, e.g. "Cream cable knit". colorHex: dominant garment colour, ignore background. ' +
  'warmth: 0 (summer) to 3 (heavy winter). Not clothing: isClothing false, best guess for the rest.';

export async function tagGarment({ image }) {
  const img = parseImage(image);
  return cached('tag:' + hash(img.data), () => ask({
    tag: true, system: TAG_SYSTEM, text: 'Tag it.', image: img,
    schema: TagSchema, jsonSchema: TagJson, maxTokens: 200, detail: 'low',
  }));
}

/* ---------------- Stylist + inspiration ---------------- */

const LookSchema = z.object({
  reply: z.string(),
  outfitName: z.string(),
  top: z.string(),
  bottom: z.string(),
  shoes: z.string(),
  hat: z.string(),
  bag: z.string(),
  shopPicks: z.array(z.object({ ref: z.string(), reason: z.string() })),
  inspirationPieces: z.array(z.object({ description: z.string(), ref: z.string() })),
});

const LookJson = object({
  reply: str, outfitName: str, top: str, bottom: str, shoes: str, hat: str, bag: str,
  shopPicks: { type: 'array', items: object({ ref: str, reason: str }) },
  inspirationPieces: { type: 'array', items: object({ description: str, ref: str }) },
});

const STYLE_SYSTEM =
  'You are the stylist in a wardrobe app. Build an outfit from CLOSET refs (c…). ' +
  'Use SHOP refs (s…) for top/bottom/shoes only if the user asks to buy or the closet lacks that slot. ' +
  'hat/bag: a ref or "". Never invent refs. Prefer pieces not worn recently; respect the weather. ' +
  'shopPicks: 0-3 SHOP refs that pair with the closet, within budget, reason under 12 words. ' +
  'With a photo: list its key pieces in inspirationPieces with the closest ref (closet first, then shop, else ""). ' +
  'Without a photo: inspirationPieces is []. reply: 1-2 short sentences. outfitName: 2-3 words.';

const SHOP_CAP = 15;
const top3 = (rec) => Object.entries(rec ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
const clean = (v) => String(v ?? '').replace(/[|\n]/g, ' ').trim().slice(0, 40);

/** Request -> compact, deterministic prompt plus the ref table to map answers back. */
export function buildStylePrompt({ prompt, closet = [], shop = [], weather, preferences, budget, hasImage }) {
  const prefs = { styles: top3(preferences?.styles), colors: top3(preferences?.colors), stores: top3(preferences?.stores) };
  const liked = (i) => (prefs.styles.includes(i.style) ? 2 : 0) + (prefs.stores.includes(i.store) ? 1 : 0);
  const shopPool = shop
    .filter((i) => !budget || !i.price || i.price <= budget)
    .map((i, n) => [i, n])
    .sort((a, b) => liked(b[0]) - liked(a[0]) || a[1] - b[1]) // stable: keeps catalogue order on ties
    .slice(0, SHOP_CAP)
    .map(([i]) => i);

  const refs = new Map();
  const line = (i, ref) => {
    refs.set(ref, i.id);
    const base = [ref, i.slot, clean(i.name), clean(i.colorName ?? i.color), clean(i.pattern), clean(i.style), clean(i.season)];
    return (i.owned ? [...base, i.wears ?? 0, i.daysSinceWorn ?? '-'] : [...base, i.price ?? '', clean(i.store)]).join('|');
  };
  const closetLines = closet.filter((i) => SLOTS.includes(i.slot)).map((i, n) => line(i, 'c' + n));
  const shopLines = shopPool.filter((i) => SLOTS.includes(i.slot)).map((i, n) => line(i, 's' + n));

  const request = clean(prompt).length ? String(prompt).slice(0, 400) : hasImage ? 'Recreate this look with what I own.' : 'Style me for today.';
  const text =
    `WEATHER: ${Math.round(weather?.tempF ?? 65)}F ${weather?.condition ?? ''}\n` +
    `LIKES: styles=${prefs.styles.join(',') || '-'} colors=${prefs.colors.join(',') || '-'}\n` +
    `BUDGET: ${budget ? '$' + budget : '-'}\n` +
    `CLOSET (ref|slot|name|color|pattern|style|season|wears|daysSinceWorn):\n${closetLines.join('\n') || '-'}\n` +
    `SHOP (ref|slot|name|color|pattern|style|season|price|store):\n${shopLines.join('\n') || '-'}\n` +
    `REQUEST: ${request}`;
  return { text, refs };
}

export async function styleLook(input) {
  const image = input.image ? parseImage(input.image) : null;
  // Weather is bucketed to 5 °F so the cache survives small forecast changes.
  const weather = { tempF: Math.round((input.weather?.tempF ?? 65) / 5) * 5, condition: input.weather?.condition };
  const { text, refs } = buildStylePrompt({ ...input, weather, hasImage: !!image });
  const key = 'style:' + hash(text + '|' + (image ? hash(image.data) : ''));
  const out = await cached(key, () => ask({
    system: STYLE_SYSTEM, text, image, schema: LookSchema, jsonSchema: LookJson,
    maxTokens: image ? 700 : 450, detail: 'medium',
  }));

  // Map short refs back to real ids and drop anything that isn't a real item.
  const id = (ref) => refs.get(String(ref ?? '').trim()) ?? null;
  const isShop = (ref) => /^s\d+$/.test(String(ref ?? '').trim());
  return {
    reply: out.reply,
    outfitName: out.outfitName,
    selection: { top: id(out.top), bottom: id(out.bottom), shoes: id(out.shoes), hat: id(out.hat), bag: id(out.bag) },
    shopPicks: out.shopPicks.filter((p) => isShop(p.ref) && id(p.ref)).slice(0, 3).map((p) => ({ id: id(p.ref), reason: p.reason })),
    inspirationPieces: out.inspirationPieces.map((p) => ({ description: p.description, matchedId: id(p.ref) })),
  };
}
