// AI features (auto-tagging, stylist, inspiration recreate) on Claude or Gemini.
// Keys live on the server only (ANTHROPIC_API_KEY and/or GEMINI_API_KEY). The browser never sees them.
// The provider is picked from the model name, so switching is one env var:
//   AI_TAG_MODEL=gemini-3.5-flash-lite   AI_STYLE_MODEL=claude-opus-5-5
// Compare before switching: `npm run eval:tagging`.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

import { createHash } from 'node:crypto';

const hasClaude = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const hasGemini = () => !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);

// Defaults: Gemini when only a Gemini key is set, otherwise Claude.
const DEFAULT_CLAUDE = process.env.CLAUDE_MODEL ?? 'claude-opus-5-5';
const TAG_MODEL = process.env.AI_TAG_MODEL ?? process.env.CLAUDE_TAG_MODEL
  ?? (hasGemini() && !hasClaude() ? 'gemini-3.5-flash-lite' : DEFAULT_CLAUDE);
const STYLE_MODEL = process.env.AI_STYLE_MODEL
  ?? (hasGemini() && !hasClaude() ? 'gemini-3.8-flash' : DEFAULT_CLAUDE);
const isGemini = (model) => model.startsWith('gemini');

// $ per million tokens [input, output (Gemini: including thinking), cache read].
// Claude: price list as of Nov 2026 (https://platform.claude.com/docs/en/about-claude/pricing).
// Gemini: paid tier as of Dec 2026 (https://aistudio.google.com/docs/pricing); 3.8 Flash doubles on 1 Jan 2027.
// Check both pages before relying on these numbers.
const PRICES = {
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.005],
  'gemini-3.5-flash-lite': [0.3, 2.5, 0.03],
  'gemini-3.1-flash-lite': [0.25, 1.5, 0.025],
  'gemini-3.8-flash': [0.75, 3.75, 0.075],
  'gemini-4-hydrogen': [1.5, 7.5, 0.15],
};

/** Running totals since the server started, per feature. Logged after every call. */
export const usageTotals = {};

/** usage: { input, cacheWrite, cacheRead, output } with input excluding cached tokens. */
function recordUsage(feature, model, { input = 0, cacheWrite: write = 0, cacheRead: read = 0, output = 0 }) {
  const [inRate, outRate, readRate] = PRICES[model] ?? [NaN, NaN, NaN];
  const cost = (input * inRate + write * inRate * 1.25 + read * readRate + output * outRate) / 1e6;
  const t = (usageTotals[feature] ??= { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, cost: 0 });
  Object.assign(t, {
    calls: t.calls + 1, input: t.input + input, cacheWrite: t.cacheWrite + write,
    cacheRead: t.cacheRead + read, output: t.output + output, cost: t.cost + cost,
  });
  console.log(`[ai:${feature}] ${model} in=${input} cacheWrite=${write} cacheRead=${read} out=${output} ~$${cost.toFixed(4)}`
    + ` | ${feature} so far: ${t.calls} calls ~$${t.cost.toFixed(3)}`);
}

let claude = null;
let gemini = null;
export const modelUsable = (model) => (isGemini(model) ? hasGemini() : hasClaude());
export const aiEnabled = () => modelUsable(TAG_MODEL) || modelUsable(STYLE_MODEL);
/** Which provider each feature uses, so the app can show the right privacy notice. */
export const aiProviders = () => ({
  tag: isGemini(TAG_MODEL) ? 'gemini' : 'claude',
  style: isGemini(STYLE_MODEL) ? 'gemini' : 'claude',
});
const getClaude = () => (claude ??= new Anthropic({ timeout: 25_000, maxRetries: 0 }));
const getGemini = () => (gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY }));

const SLOTS = ['top', 'bottom', 'shoes', 'hat', 'bag'];

/**
 * One structured call. `content` is in Claude's block format (text + image blocks); the Gemini
 * path translates it. `imageDetail` sets Gemini's per-image resolution: low = 280 tokens,
 * medium = 560, high = 1120 (Claude bills by pixel count instead, so we send small images).
 */
function ask(args) {
  return isGemini(args.model) ? askGemini(args) : askClaude(args);
}

/** On a policy refusal the API retries on a fallback model ("default" routing). */
async function askClaude({ feature, model, system, content, schema, effort }) {
  // Haiku has no server-side refusal fallback, so only send it to the larger models.
  const fallback = model.startsWith('claude-haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
  const res = await getClaude().beta.messages.parse({
    model,
    max_tokens: 16000,
    ...fallback,
    output_config: { format: betaZodOutputFormat(schema), effort },
    system,
    messages: [{ role: 'user', content }],
  });
  const u = res.usage ?? {};
  recordUsage(feature, model, {
    input: u.input_tokens, cacheWrite: u.cache_creation_input_tokens, cacheRead: u.cache_read_input_tokens, output: u.output_tokens,
  });
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('refused'), { code: 'AI_REFUSED' });
  if (!res.parsed_output) throw Object.assign(new Error('no output'), { code: 'AI_FAILED' });
  return res.parsed_output;
}

// Gemini thinking levels. Flash-Lite supports "minimal" (near-off); 3.8 Flash's lowest is "low".
const geminiThinking = (model, effort) =>
  effort === 'low' ? (model.includes('flash-lite') ? 'minimal' : 'low') : effort === 'medium' ? 'low' : 'medium';

// Plain JSON Schema for Gemini (drop the $schema marker, which its schema subset doesn't use).
const jsonSchema = (schema) => { const { $schema, ...rest } = z.toJSONSchema(schema); return rest; };

async function askGemini({ feature, model, system, content, schema, effort, imageDetail = 'low' }) {
  // A list of parts is read as conversation steps, so wrap them in one user turn.
  const input = [{
    type: 'user_input',
    content: content.map((b) =>
      b.type === 'image'
        ? { type: 'image', data: b.source.data, mime_type: b.source.media_type, resolution: imageDetail }
        : { type: 'text', text: b.text }),
  }];
  const res = await getGemini().interactions.create({
    model,
    system_instruction: system,
    input,
    store: false, // don't keep shopper photos on Google's side
    generation_config: { thinking_level: geminiThinking(model, effort) },
    response_format: { type: 'text', mime_type: 'application/json', schema: jsonSchema(schema) },
  });
  const u = res.usage ?? {};
  const cached = u.total_cached_tokens ?? 0;
  recordUsage(feature, model, {
    input: (u.total_input_tokens ?? 0) - cached, cacheRead: cached,
    output: (u.total_output_tokens ?? 0) + (u.total_thought_tokens ?? 0),
  });
  let parsed;
  try {
    parsed = schema.parse(JSON.parse(res.output_text ?? ''));
  } catch {
    throw Object.assign(new Error('no output'), { code: 'AI_FAILED' });
  }
  return parsed;
}

const imageBlock = (dataUrl) => {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl ?? '');
  if (!m) throw Object.assign(new Error('bad image'), { code: 'UNSUPPORTED_IMAGE' });
  return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
};

/* ---------------- Auto-tagging ---------------- */

const TagSchema = z.object({
  isClothing: z.boolean(),
  name: z.string(),
  slot: z.enum(SLOTS),
  colorHex: z.string(),
  colorName: z.string(),
  pattern: z.enum(['Solid', 'Striped', 'Plaid', 'Graphic', 'Floral', 'Patterned', 'Denim wash', 'Textured']),
  season: z.enum(['Spring', 'Summer', 'Fall', 'Winter', 'All year']),
  style: z.enum(['streetwear', 'minimal', 'classic', 'sporty', 'formal', 'boho']),
  warmth: z.number().int(),
});

// Same image, same tags. Cache results (and calls still running) by image digest, so re-scans,
// retries and the shared demo photos never pay twice. Bounded LRU; cleared on restart.
const tagCache = new Map();
const TAG_CACHE_MAX = 500;

export function tagGarment({ image }) {
  const key = createHash('sha256').update(String(image ?? '')).digest('hex');
  const hit = tagCache.get(key);
  if (hit) {
    tagCache.delete(key);
    tagCache.set(key, hit); // most recently used goes last
    return hit;
  }
  const pending = tagGarmentUncached(image).catch((e) => {
    tagCache.delete(key); // never keep a failure
    throw e;
  });
  tagCache.set(key, pending);
  if (tagCache.size > TAG_CACHE_MAX) tagCache.delete(tagCache.keys().next().value);
  return pending;
}

/** No cache. Exported for scripts/eval-tagging.mjs, which compares models on the same photos. */
export async function tagGarmentUncached(image, model = TAG_MODEL) {
  return ask({
    feature: `tag:${model}`,
    model,
    effort: 'low',
    schema: TagSchema,
    system:
      'You tag photos of a single clothing item for a digital wardrobe app. ' +
      'slot: top (shirts, sweaters, jackets, dresses), bottom (pants, shorts, skirts), shoes, hat, bag (also other accessories). ' +
      'name: 2-4 words a person would say, e.g. "Cream cable knit", "Black cargo pants". ' +
      'colorHex: the dominant garment colour (ignore the background). ' +
      'warmth: 0 (very light, summer) to 3 (heavy winter). ' +
      'If the photo does not show clothing, set isClothing false and make a best guess for the rest.',
    content: [imageBlock(image), { type: 'text', text: 'Tag this item.' }],
  });
}

/* ---------------- Stylist + inspiration ---------------- */

const LookSchema = z.object({
  reply: z.string(),
  outfitName: z.string(),
  top: z.string(),
  bottom: z.string(),
  shoes: z.string(),
  hat: z.string().nullable(),
  bag: z.string().nullable(),
  shopPicks: z.array(z.object({ id: z.string(), reason: z.string() })),
  inspirationPieces: z.array(z.object({ description: z.string(), matchedId: z.string().nullable() })),
});

const compact = (i) => ({
  id: i.id,
  name: i.name,
  slot: i.slot,
  color: i.colorName ?? i.color,
  pattern: i.pattern,
  style: i.style,
  season: i.season,
  ...(i.owned ? { wears: i.wears, daysSinceWorn: i.daysSinceWorn } : { price: i.price, store: i.store }),
});

export async function styleLook({ prompt, image, closet, shop, weather, preferences, budget }) {
  const closetIds = new Set(closet.map((i) => i.id));
  const shopIds = new Set(shop.map((i) => i.id));

  const system =
    'You are the personal stylist inside a wardrobe app. You build outfits from the user\'s real closet. ' +
    'Rules: top, bottom and shoes must be ids from CLOSET (or from SHOP only when the user asks to buy something or a closet gap makes the look impossible). ' +
    'hat and bag are optional ids or null. Never invent ids. ' +
    'Favour pieces the user has not worn recently when it works, and respect the weather. ' +
    'shopPicks: 0-3 SHOP ids worth buying that would pair with this closet, each with a one-line reason mentioning what it goes with; respect the budget. ' +
    'If an inspiration photo is attached, describe its key pieces in inspirationPieces and set matchedId to the closest CLOSET id (or SHOP id if nothing in the closet is close, or null). ' +
    'Otherwise return inspirationPieces as an empty list. ' +
    'reply: 1-3 short, friendly sentences explaining the look. outfitName: 2-3 words.';

  // Prompt caching is a prefix match. The shop and closet change rarely, so they go first with a
  // cache breakpoint, and repeat stylist calls re-read them at the cache rate. Weather,
  // preferences, the photo and the request change every call, so they come after it.
  const catalog =
    `SHOP: ${JSON.stringify(shop.map(compact))}\n` +
    `CLOSET: ${JSON.stringify(closet.map(compact))}`;
  const request =
    `WEATHER: ${JSON.stringify(weather)}\n` +
    `PREFERENCES (learned from what the user saves, tries on and taps): ${JSON.stringify(preferences ?? {})}\n` +
    `BUDGET for new items: ${budget ? `$${budget}` : 'none given'}\n\n` +
    `REQUEST: ${prompt || (image ? 'Recreate this look with what I own.' : 'Style me for today.')}`;

  const content = [
    { type: 'text', text: catalog, cache_control: { type: 'ephemeral' } },
    ...(image ? [imageBlock(image)] : []),
    { type: 'text', text: request },
  ];
  // Inspiration photos need more detail than a single garment (several pieces in one shot).
  const out = await ask({ feature: 'style', model: STYLE_MODEL, effort: 'medium', imageDetail: 'medium', schema: LookSchema, system, content });

  // Never trust ids blindly: drop anything that isn't a real item.
  const valid = (id) => (id && (closetIds.has(id) || shopIds.has(id)) ? id : null);
  return {
    reply: out.reply,
    outfitName: out.outfitName,
    selection: { top: valid(out.top), bottom: valid(out.bottom), shoes: valid(out.shoes), hat: valid(out.hat), bag: valid(out.bag) },
    shopPicks: out.shopPicks.filter((p) => shopIds.has(p.id)).slice(0, 3),
    inspirationPieces: out.inspirationPieces.map((p) => ({ ...p, matchedId: valid(p.matchedId) })),
  };
}
