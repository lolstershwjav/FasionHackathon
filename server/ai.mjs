// AI features (auto-tagging, stylist, inspiration recreate) on the Claude API.
// Needs ANTHROPIC_API_KEY on the server. The browser never sees the key.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

const MODEL = process.env.CLAUDE_MODEL ?? 'claude-opus-5-5';

let client = null;
export const aiEnabled = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const getClient = () => (client ??= new Anthropic({ timeout: 25_000, maxRetries: 0 }));

const SLOTS = ['top', 'bottom', 'shoes', 'hat', 'bag'];

/** One structured call. On a policy refusal the API retries on a fallback model ("default" routing). */
async function ask({ system, content, schema, effort }) {
  const res = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { format: betaZodOutputFormat(schema), effort },
    system,
    messages: [{ role: 'user', content }],
  });
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('refused'), { code: 'AI_REFUSED' });
  if (!res.parsed_output) throw Object.assign(new Error('no output'), { code: 'AI_FAILED' });
  return res.parsed_output;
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

export async function tagGarment({ image }) {
  return ask({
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

  const context =
    `WEATHER: ${JSON.stringify(weather)}\n` +
    `PREFERENCES (learned from what the user saves, tries on and taps): ${JSON.stringify(preferences ?? {})}\n` +
    `BUDGET for new items: ${budget ? `$${budget}` : 'none given'}\n` +
    `CLOSET: ${JSON.stringify(closet.map(compact))}\n` +
    `SHOP: ${JSON.stringify(shop.map(compact))}\n\n` +
    `REQUEST: ${prompt || (image ? 'Recreate this look with what I own.' : 'Style me for today.')}`;

  const content = image ? [imageBlock(image), { type: 'text', text: context }] : [{ type: 'text', text: context }];
  const out = await ask({ effort: 'medium', schema: LookSchema, system, content });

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
