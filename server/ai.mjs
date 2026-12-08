// AI features (auto-tagging, stylist, inspiration recreate) use Gemini first,
// with the existing Claude integration retained when no Gemini key is configured.
// Both API keys are server-only; the browser never receives either credential.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

const CLAUDE_MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5";
const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
// Flash-Lite is a lower-latency fallback for temporary 503 capacity errors.
const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL ?? "gemini-3.5-flash-lite";

let client = null;
export const aiEnabled = () => !!(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
export const aiProvider = () => process.env.GEMINI_API_KEY ? "Gemini" : aiEnabled() ? "Claude" : null;
const getClient = () => (client ??= new Anthropic({ timeout: 25_000, maxRetries: 0 }));

const SLOTS = ["top", "bottom", "shoes", "hat", "bag"];

/** Call one Gemini model with structured output. */
async function requestGeminiModel({ model, system, parts, responseSchema }) {
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema,
          maxOutputTokens: 5000,
        },
      }),
      signal: AbortSignal.timeout(25_000),
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof payload?.error?.message === "string" ? payload.error.message.slice(0, 240) : "Gemini request failed";
    throw Object.assign(new Error(message), { code: "GEMINI_FAILED", status: response.status, model });
  }
  return payload;
}

/** Gemini structured output keeps the server response predictable for the React client.
 * If the primary model is temporarily at capacity (HTTP 503), try Flash-Lite once.
 * This avoids returning rule-based picks for a transient model-capacity spike.
 */
async function askGemini({ system, content, schema, responseSchema }) {
  const parts = content.map((part) => part.type === "text"
    ? { text: part.text }
    : { inlineData: { mimeType: part.source.media_type, data: part.source.data } });

  let payload;
  try {
    payload = await requestGeminiModel({ model: GEMINI_MODEL, system, parts, responseSchema });
  } catch (error) {
    if (error?.status !== 503 || GEMINI_FALLBACK_MODEL === GEMINI_MODEL) throw error;
    console.warn("Gemini primary model is overloaded; trying fallback model", {
      primaryModel: GEMINI_MODEL,
      fallbackModel: GEMINI_FALLBACK_MODEL,
    });
    try {
      payload = await requestGeminiModel({ model: GEMINI_FALLBACK_MODEL, system, parts, responseSchema });
    } catch (fallbackError) {
      if (fallbackError?.status === 503) {
        throw Object.assign(
          new Error("Gemini is temporarily overloaded on both the primary and fallback models. Please try again shortly."),
          { code: "GEMINI_OVERLOADED", status: 503, model: GEMINI_FALLBACK_MODEL },
        );
      }
      throw fallbackError;
    }
  }

  const text = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
  if (!text) throw Object.assign(new Error("Gemini returned no structured output"), { code: "AI_FAILED" });
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw Object.assign(new Error("Gemini returned an invalid response"), { code: "AI_INVALID_OUTPUT" });
  }
}

/** Gemini is primary; Claude remains available when no Gemini key is configured. */
async function ask({ system, content, schema, responseSchema, effort }) {
  if (process.env.GEMINI_API_KEY) {
    return askGemini({ system, content, schema, responseSchema, effort });
  }
  const res = await getClient().beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { format: betaZodOutputFormat(schema), effort },
    system,
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") throw Object.assign(new Error("refused"), { code: "AI_REFUSED" });
  if (!res.parsed_output) throw Object.assign(new Error("no output"), { code: "AI_FAILED" });
  return res.parsed_output;
}

const imageBlock = (dataUrl) => {
  const match = new RegExp("^data:(image/(?:jpeg|png|webp|gif));base64,(.+)$").exec(dataUrl ?? "");
  if (!match) throw Object.assign(new Error("bad image"), { code: "UNSUPPORTED_IMAGE" });
  return { type: "image", source: { type: "base64", media_type: match[1], data: match[2] } };
};

/* ---------------- Auto-tagging ---------------- */

const TagSchema = z.object({
  isClothing: z.boolean(),
  name: z.string(),
  slot: z.enum(SLOTS),
  colorHex: z.string(),
  colorName: z.string(),
  pattern: z.enum(["Solid", "Striped", "Plaid", "Graphic", "Floral", "Patterned", "Denim wash", "Textured"]),
  season: z.enum(["Spring", "Summer", "Fall", "Winter", "All year"]),
  style: z.enum(["streetwear", "minimal", "classic", "sporty", "formal", "boho"]),
  warmth: z.number().int(),
});

const TagResponseSchema = {
  type: "OBJECT",
  properties: {
    isClothing: { type: "BOOLEAN" },
    name: { type: "STRING" },
    slot: { type: "STRING", enum: SLOTS },
    colorHex: { type: "STRING" },
    colorName: { type: "STRING" },
    pattern: { type: "STRING", enum: ["Solid", "Striped", "Plaid", "Graphic", "Floral", "Patterned", "Denim wash", "Textured"] },
    season: { type: "STRING", enum: ["Spring", "Summer", "Fall", "Winter", "All year"] },
    style: { type: "STRING", enum: ["streetwear", "minimal", "classic", "sporty", "formal", "boho"] },
    warmth: { type: "INTEGER" },
  },
  required: ["isClothing", "name", "slot", "colorHex", "colorName", "pattern", "season", "style", "warmth"],
};

export async function tagGarment({ image }) {
  return ask({
    effort: "low",
    schema: TagSchema,
    responseSchema: TagResponseSchema,
    system:
      "You tag photos of a single clothing item for a digital wardrobe app. " +
      "slot: top (shirts, sweaters, jackets, dresses), bottom (pants, shorts, skirts), shoes, hat, bag (bags and small accessories). " +
      "name: 2-4 words a person would say, e.g. Cream cable knit, Black cargo pants. " +
      "colorHex: the dominant garment colour (ignore the background). " +
      "warmth: 0 (very light, summer) to 3 (heavy winter). " +
      "If the photo does not show clothing, set isClothing false and make a best guess for the rest.",
    content: [imageBlock(image), { type: "text", text: "Tag this item." }],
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
  accessories: z.array(z.object({
    name: z.string(),
    category: z.string(),
    reason: z.string(),
    itemId: z.string().nullable(),
  })),
});

const LookResponseSchema = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING" },
    outfitName: { type: "STRING" },
    top: { type: "STRING" },
    bottom: { type: "STRING" },
    shoes: { type: "STRING" },
    hat: { type: "STRING", nullable: true },
    bag: { type: "STRING", nullable: true },
    shopPicks: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { id: { type: "STRING" }, reason: { type: "STRING" } }, required: ["id", "reason"] },
    },
    inspirationPieces: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { description: { type: "STRING" }, matchedId: { type: "STRING", nullable: true } }, required: ["description", "matchedId"] },
    },
    accessories: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          category: { type: "STRING" },
          reason: { type: "STRING" },
          itemId: { type: "STRING", nullable: true },
        },
        required: ["name", "category", "reason", "itemId"],
      },
    },
  },
  required: ["reply", "outfitName", "top", "bottom", "shoes", "hat", "bag", "shopPicks", "inspirationPieces", "accessories"],
};

const compact = (item) => ({
  id: item.id,
  name: item.name,
  slot: item.slot,
  color: item.colorName ?? item.color,
  pattern: item.pattern,
  style: item.style,
  season: item.season,
  warmth: item.warmth,
  ...(item.owned ? { wears: item.wears, daysSinceWorn: item.daysSinceWorn } : { price: item.price, store: item.store }),
});

const avoidTokensFor = (item) => [
  "item:" + item.id,
  item.style && item.style !== "any" ? "style:" + item.style.toLowerCase() : null,
  (item.colorName ?? item.color) ? "color:" + String(item.colorName ?? item.color).toLowerCase() : null,
  "type:" + item.slot,
].filter(Boolean);

export async function styleLook({ prompt, image, closet, shop, weather, preferences, budget, anchorItemId }) {
  const closetIds = new Set(closet.map((item) => item.id));
  const shopIds = new Set(shop.map((item) => item.id));
  const anchor = closet.find((item) => item.id === anchorItemId) ?? null;
  const avoid = Array.isArray(preferences?.avoid) ? preferences.avoid : [];
  const isAvoided = (item) => avoidTokensFor(item).some((token) => avoid.includes(token));
  const accessoryAvoid = (category) => avoid.includes("accessory:" + String(category).trim().toLowerCase());

  const system =
    "You are the personal stylist inside FitLocker. Build complete, wearable outfits using the user's real wardrobe. " +
    "Top, bottom and shoes must be ids from CLOSET; use SHOP only when the user explicitly asks to shop or the closet cannot make a workable outfit. " +
    "hat and bag are optional CLOSET ids or null. Never invent ids. " +
    "Never recommend an item that matches the AVOID list. Treat every avoid entry as a firm preference, not a suggestion. " +
    "If ANCHOR ITEM is supplied, it must be included in the outfit in its matching slot; do not replace it. " +
    "Suggest 0-3 optional accessories such as a watch, belt, sunglasses, jewelry, scarf or bag. Prefer a matching item from CLOSET and set itemId to that CLOSET id; otherwise set itemId to null and give a practical suggestion. " +
    "Do not suggest accessory categories listed in AVOID. Avoid suggesting accessories the user has already rejected. " +
    "Favour pieces the user has not worn recently when it works, and respect the weather, temperature, wind and rain. " +
    "shopPicks: 0-3 SHOP ids worth buying that would pair with this closet, each with a one-line reason; respect the budget. " +
    "If an inspiration photo is attached, describe its key pieces in inspirationPieces and set matchedId to the closest CLOSET id (or SHOP id if nothing in the closet is close, or null). " +
    "Otherwise return inspirationPieces as an empty list. " +
    "reply: 1-3 short, friendly sentences explaining the look. outfitName: 2-3 words.";

  const context = [
    "WEATHER: " + JSON.stringify(weather),
    "PREFERENCES: " + JSON.stringify(preferences ?? {}),
    "AVOID: " + JSON.stringify(avoid),
    "ANCHOR ITEM: " + JSON.stringify(anchor ? compact(anchor) : null),
    "BUDGET for new items: " + (budget ? "$" + budget : "none given"),
    "CLOSET: " + JSON.stringify(closet.map(compact)),
    "SHOP: " + JSON.stringify(shop.map(compact)),
    "REQUEST: " + (prompt || (image ? "Recreate this look with what I own." : "Style me for today.")),
  ].join("\n");

  const content = image ? [imageBlock(image), { type: "text", text: context }] : [{ type: "text", text: context }];
  const out = await ask({ effort: "medium", schema: LookSchema, responseSchema: LookResponseSchema, system, content });

  // Never trust model-generated identifiers. Every selected item must exist in the supplied wardrobe/shop.
  const valid = (id) => {
    if (!id) return null;
    const item = closet.find((entry) => entry.id === id) ?? shop.find((entry) => entry.id === id);
    return item && (!isAvoided(item) || item.id === anchor?.id) ? id : null;
  };
  const selection = {
    top: valid(out.top),
    bottom: valid(out.bottom),
    shoes: valid(out.shoes),
    hat: valid(out.hat),
    bag: valid(out.bag),
  };
  if (anchor) selection[anchor.slot] = anchor.id;

  return {
    reply: out.reply,
    outfitName: out.outfitName,
    selection,
    shopPicks: out.shopPicks.filter((pick) => shopIds.has(pick.id) && !isAvoided(shop.find((item) => item.id === pick.id))).slice(0, 3),
    inspirationPieces: out.inspirationPieces.map((piece) => ({ ...piece, matchedId: valid(piece.matchedId) })),
    accessories: out.accessories
      .filter((accessory) => {
        if (accessoryAvoid(accessory.category)) return false;
        if (!accessory.itemId) return true;
        const match = closet.find((item) => item.id === accessory.itemId);
        return !!match && ["hat", "bag"].includes(match.slot) && !isAvoided(match);
      })
      .slice(0, 3)
      .map((accessory) => ({ ...accessory, itemId: accessory.itemId && closetIds.has(accessory.itemId) ? accessory.itemId : null })),
  };
}
