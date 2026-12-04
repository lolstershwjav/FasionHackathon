# FitLocker API contract

The backend is `backend/index.mjs` (Node, no framework). Base URL: `http://localhost:8787` locally (the Vite dev server proxies `/api`), or the deployed server (`VITE_API_BASE`).

Every response is JSON. Example responses for every route live in [`backend/fixtures/`](../backend/fixtures). They come from the real server, and `npm test` fails if a response's shape drifts from its fixture. Build UI against the fixtures and you will get the same shape from the server.

## Conventions

- **Session:** call `POST /api/session` once, keep the `token` (the app stores it in `localStorage`) and send `Authorization: Bearer <token>`. Routes marked 🔒 return `401 no_session` without it. There are no accounts or passwords: a session is one device's anonymous profile.
- **Errors:** `{ "error": { "code": "lower_snake", "message"?: "..." } }` with a matching HTTP status. Fixture: `error.json`.
- **IDs:** wardrobe items and outfits keep the IDs the client gives them. Catalogue IDs are `shop-N` (demo) or `p-<hash>` (imported).
- **Times:** ISO-8601 UTC. Credit "days" are UTC dates.

## Status and session

| Method | Path | Body | Response (fixture) |
|---|---|---|---|
| GET | `/api/status` | | which features are on, the catalogue freshness label, and shared Clothsy credit use (`status.json`) |
| POST | `/api/session` | | `201 { token, sessionId }` (`session.json`) |
| GET 🔒 | `/api/me` | | `{ sessionId, preferences, profile, credits }` (`me.json`) |
| DELETE 🔒 | `/api/me` | | deletes everything stored for the session |

## Wardrobe, outfits, preferences 🔒

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/me/state` | | `{ items, outfits, preferences, profile, credits }` (`state.json`) |
| PUT | `/api/me/state` | `{ items?, outfits?, preferences?, profile? }` | replaces the stored lists with these (first sync from a device), returns the state |
| GET | `/api/wardrobe` | | `{ items: Item[] }` |
| PUT | `/api/wardrobe/:id` | `Item` | upserts one item (the body `id` must equal `:id`) |
| DELETE | `/api/wardrobe/:id` | | `{ deleted: true }`, or `404` |
| GET / PUT / DELETE | `/api/outfits[/:id]` | `Outfit` | same as wardrobe |
| PUT | `/api/me/preferences` | `{ styles, stores, colors, prices }` | the saved preferences |
| PUT | `/api/me/profile` | `{ displayName?, sizes?, budget? }` | merged profile |
| DELETE | `/api/me/photos` | | forgets this session's uploads and renders `{ uploads, renders }` (`photos-delete.json`) |

`Item` is stored as-is (extra fields are kept). Required fields: `id`, `name`, `slot` (`top|bottom|shoes|hat|bag`), `owned` (boolean), `color` (hex). `Outfit`: `id`, `name`, `selection: { top, bottom, shoes, hat, bag }` (IDs or null). Max 3 MB per item (scanned cutouts are data URLs).

## Feedback 🔒

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/feedback` | `{ itemId, kind, weight? }` | `201` the stored event (`feedback.json`) |
| GET | `/api/feedback` | | `{ items: [...] }`, newest first, last 100 |

`kind` is one of: `view`, `tap`, `like`, `dislike`, `save`, `render`, `wear`, `shop_click`, `purchase`. The app sends `tap`, `render`, `save`, `wear` and `shop_click`.

## Catalogue

| Method | Path | Response |
|---|---|---|
| GET | `/api/catalog` | `{ items: Product[], total, limit, offset, facets, freshness }` (`catalog.json`) |
| GET | `/api/catalog/:id` | `Product` (`catalog-item.json`, `catalog-item-verified.json`), or `404` |
| POST | `/api/catalog/import` | admin only: header `X-Admin-Token: $CATALOG_ADMIN_TOKEN`, body `{ url, category?, style? }`, returns `201 Product` |

Query parameters for `GET /api/catalog` (all optional, lists are comma-separated, matching ignores case):

| Param | Example | Meaning |
|---|---|---|
| `q` | `wool trousers` | every word must appear in name, brand, store, style, colour or category |
| `category` | `top,shoes` | slot |
| `brand`, `store`, `style`, `color` | `Stride` | exact match on any listed value |
| `minPrice`, `maxPrice` | `20`, `80` | inclusive |
| `source` | `verified` | `demo` or `verified` |
| `sort` | `price-asc` | `price-asc`, `price-desc`, `newest`, `name`; default is verified first, then by name |
| `limit`, `offset` | `50`, `0` | `limit` is 1-500 (default 50) |
| `includeUnavailable` | `1` | also return sold-out products |

`Product`: `id, category, name, imageUrl, price, currency, brand, store, url, sizes[], colors[], colorHex, colorName, style, rarity, available, source, verifiedAt`.

**Freshness.** `source: "demo"` products are made up (no links, illustrative prices). `source: "verified"` products were read from the shop's own product page (schema.org JSON-LD, or Open Graph tags as a fallback) at `verifiedAt`. `freshness.label` is a ready-to-show sentence. Re-check prices with `npm run catalog -- verify`.

## Credits

| Method | Path | Response |
|---|---|---|
| GET | `/api/credits` | `{ style: StyleCredits \| null, clothsy: { day, usedToday, usedTotal, dailyLimit } }` (`credits.json`) |
| POST 🔒 | `/api/credits/unlock` | simulated pay-per-suggestion: +10 stylist sessions today, `charged: false` (`credits-unlock.json`) |

Stylist sessions: 10 free per session per day. Clothsy credits are one shared team counter, increased once per successful render. With `CLOTHSY_DAILY_CREDIT_LIMIT` set, new try-ons are refused with `402 insufficient_credits` once the limit is reached.

## AI (needs `ANTHROPIC_API_KEY`, otherwise `503 ai_disabled`)

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/ai/tag` | `{ image: dataUrl }` | garment tags (`tag.json`) |
| POST | `/api/ai/style` | `{ prompt, image?, closet: Item[], shop: Item[], weather, preferences, budget? }` | look + `credits` (`style.json`). With a session it spends one stylist credit, or returns `402 out_of_style_credits` |

## Try-on (needs `CLOTHSY_API_KEY`, otherwise `503 tryon_disabled`)

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/person-image`, `/api/image` | multipart, field `image` (JPEG/PNG, 4 MB or less) | `{ id, expiresAt }` (`image-upload.json`) |
| POST | `/api/try-on` | `{ personImageId \| personImageUrl, garmentImageId \| garmentImageUrl, title?, consent: true, adult: true }` | `{ id, duplicate }` (`tryon-create.json`) |
| GET | `/api/try-on/:id` | | `{ status: pending\|success\|failed, resultUrl?, message? }` (`tryon-status.json`) |

- `consent` and `adult` must both be `true` (the app's consent dialog asks for both), otherwise `403 consent_required`.
- **Duplicate requests:** the same person and garment within 24 hours return the existing job (`duplicate: true`) and spend no credit. After a failed render, a new request creates a new job.
- Poll every 2-3 seconds. Once finished, a job's status is answered from the database without calling Clothsy again.

## Other

`GET /api/import-image?url=...` returns the image bytes of a web image or a product page's main photo, with `X-Image-Url` and `X-Page-Title` headers. It is used by the Scan tab.
