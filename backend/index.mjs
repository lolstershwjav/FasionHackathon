// FitLocker backend: one small Node server (no framework) for the whole app.
//
//   npm run server            -> http://localhost:8787
//
// Holds every secret (Clothsy + Claude keys); the browser never sees them.
// API contract: docs/API.md. Fixtures for the frontend: backend/fixtures/.
//
// Clothsy (https://clothsyai.fabricvton.com/docs/api, checked 2026-12):
//   POST /images            multipart field "file" -> { id: "img_...", expiresAt }
//   POST /tryons            JSON { personImageId|personImageUrl, garmentImageId|garmentImageUrl, title?, consent:true }
//                           header Idempotency-Key (required) -> 202 { id, status:"pending", pollUrl }
//   GET  /tryons/{id}       -> { id, status: pending|success|failed, resultUrl, message? }
//   errors                  -> { error: "...", code: "UPPER_SNAKE" }
import http from 'node:http';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { handleImportImage, ImportError } from './importImage.mjs';
import { openDb } from './db.mjs';
import { CatalogError, getProduct, importProduct, searchCatalog, seedDemoCatalog } from './catalog.mjs';
import * as U from './userdata.mjs';

const MAX_UPLOAD = 4 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

/* ---------------- request/response helpers ---------------- */

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

/** Every error goes out as { error: { code, message? } } with a lower_snake code. */
const fail = (res, status, code, message) =>
  send(res, status, { error: { code: String(code ?? 'server_error').toLowerCase(), ...(message ? { message } : {}) } });

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'too_large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = 4 * 1024 * 1024) {
  const raw = (await readBody(req, limit)).toString('utf8');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

function validate(schema, value) {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new HttpError(400, 'invalid_body', `${issue.path.join('.') || 'body'}: ${issue.message}`);
  }
  return r.data;
}

/* ---------------- request schemas ---------------- */

const Id = z.string().min(1).max(120);
const SlotEnum = z.enum(['top', 'bottom', 'shoes', 'hat', 'bag']);
const ItemSchema = z.looseObject({ id: Id, name: z.string().max(200), slot: SlotEnum, owned: z.boolean(), color: z.string().max(40) });
const SelectionSchema = z.object({ top: Id.nullable(), bottom: Id.nullable(), shoes: Id.nullable(), hat: Id.nullable(), bag: Id.nullable() });
const OutfitSchema = z.looseObject({ id: Id, name: z.string().max(120), selection: SelectionSchema });
const PrefsSchema = z.object({
  styles: z.record(z.string(), z.number()),
  stores: z.record(z.string(), z.number()),
  colors: z.record(z.string(), z.number()),
  prices: z.array(z.number()).max(50),
});
const ProfileSchema = z.object({
  displayName: z.string().max(80).nullable().optional(),
  sizes: z.record(z.string(), z.string().max(20)).optional(),
  budget: z.number().nonnegative().nullable().optional(),
});
const StateSchema = z.object({
  items: z.array(ItemSchema).max(1000).optional(),
  outfits: z.array(OutfitSchema).max(1000).optional(),
  preferences: PrefsSchema.optional(),
  profile: ProfileSchema.optional(),
});
const FeedbackSchema = z.object({ itemId: Id, kind: z.enum(U.FEEDBACK_KINDS), weight: z.number().min(-10).max(10).optional() });

/* ---------------- the app ---------------- */

/**
 * options: db (from openDb), clothsyKey, clothsyBase, allowedOrigins[], adminToken,
 *          clothsyDailyLimit, ai ({ aiEnabled, tagGarment, styleLook }), log
 */
export function createApp(options) {
  const { db, clothsyKey, adminToken, clothsyDailyLimit = 0, ai, log = console } = options;
  const clothsyBase = options.clothsyBase ?? 'https://api.clothsyai.fabricvton.com/api/v1';
  const allowedOrigins = options.allowedOrigins ?? [];

  async function upstream(path, init = {}) {
    let r;
    try {
      r = await fetch(clothsyBase + path, { ...init, headers: { Authorization: `Bearer ${clothsyKey}`, ...(init.headers ?? {}) } });
    } catch {
      throw new HttpError(502, 'network');
    }
    const body = await r.json().catch(() => ({}));
    return { status: r.status, body };
  }
  const upstreamFail = (status, body) => new HttpError(status, body?.code ?? 'server_error', body?.error);

  const requireTryOn = () => {
    if (!clothsyKey) throw new HttpError(503, 'tryon_disabled', 'CLOTHSY_API_KEY is not set on the server.');
  };

  async function session(req, required = true) {
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    const s = await U.sessionFromToken(db, token);
    if (!s && required) throw new HttpError(401, 'no_session', 'Create a session with POST /api/session first.');
    return s;
  }

  const routes = [];
  const route = (method, pattern, handler) =>
    routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler });

  /* ----- status + session ----- */

  route('GET', '/api/status', async () => ({
    tryon: !!clothsyKey,
    ai: ai.aiEnabled(),
    db: db.kind,
    catalog: (await searchCatalog(db, { limit: 1 })).freshness,
    credits: { clothsy: await U.clothsyCredits(db, clothsyDailyLimit) },
  }));

  route('POST', '/api/session', async () => {
    const s = await U.createSession(db);
    return [201, { token: s.token, sessionId: s.id }];
  });

  /* ----- me: profile, preferences, whole-state sync ----- */

  const state = async (sid) => ({
    items: await U.listDocs(db, 'wardrobe', sid),
    outfits: await U.listDocs(db, 'outfits', sid),
    ...(await U.getProfile(db, sid)),
    credits: { style: await U.styleCredits(db, sid) },
  });

  route('GET', '/api/me', async ({ req }) => {
    const s = await session(req);
    return { sessionId: s.id, ...(await U.getProfile(db, s.id)), credits: { style: await U.styleCredits(db, s.id) } };
  });

  route('DELETE', '/api/me', async ({ req }) => {
    const s = await session(req);
    await U.deleteSession(db, s.id);
    return { deleted: true };
  });

  route('GET', '/api/me/state', async ({ req }) => state((await session(req)).id));

  // Replaces the stored wardrobe/outfits with what the client sends (first sync from a device).
  route('PUT', '/api/me/state', async ({ req }) => {
    const s = await session(req);
    const body = validate(StateSchema, await readJson(req, 40 * 1024 * 1024));
    for (const [kind, docs] of [['wardrobe', body.items], ['outfits', body.outfits]]) {
      if (!docs) continue;
      const keep = new Set(docs.map((d) => d.id));
      for (const old of await U.listDocs(db, kind, s.id)) if (!keep.has(old.id)) await U.deleteDoc(db, kind, s.id, old.id);
      for (const d of docs) await U.putDoc(db, kind, s.id, d);
    }
    if (body.preferences || body.profile) await U.updateProfile(db, s.id, body);
    return state(s.id);
  });

  route('PUT', '/api/me/preferences', async ({ req }) => {
    const s = await session(req);
    return (await U.updateProfile(db, s.id, { preferences: validate(PrefsSchema, await readJson(req)) })).preferences;
  });

  route('PUT', '/api/me/profile', async ({ req }) => {
    const s = await session(req);
    return (await U.updateProfile(db, s.id, { profile: validate(ProfileSchema, await readJson(req)) })).profile;
  });

  route('DELETE', '/api/me/photos', async ({ req }) => U.forgetPhotos(db, (await session(req)).id));

  /* ----- wardrobe + outfits ----- */

  for (const [kind, schema] of [['wardrobe', ItemSchema], ['outfits', OutfitSchema]]) {
    route('GET', `/api/${kind}`, async ({ req }) => ({ items: await U.listDocs(db, kind, (await session(req)).id) }));
    route('PUT', `/api/${kind}/:id`, async ({ req, params }) => {
      const s = await session(req);
      const doc = validate(schema, await readJson(req));
      if (doc.id !== params.id) throw new HttpError(400, 'id_mismatch');
      return U.putDoc(db, kind, s.id, doc);
    });
    route('DELETE', `/api/${kind}/:id`, async ({ req, params }) => {
      const s = await session(req);
      if (!(await U.deleteDoc(db, kind, s.id, params.id))) throw new HttpError(404, 'not_found');
      return { deleted: true };
    });
  }

  /* ----- feedback ----- */

  route('POST', '/api/feedback', async ({ req }) => {
    const s = await session(req);
    return [201, await U.addFeedback(db, s.id, validate(FeedbackSchema, await readJson(req, 4096)))];
  });
  route('GET', '/api/feedback', async ({ req }) => ({ items: await U.listFeedback(db, (await session(req)).id) }));

  /* ----- catalog ----- */

  route('GET', '/api/catalog', async ({ url }) => searchCatalog(db, Object.fromEntries(url.searchParams)));

  route('GET', '/api/catalog/:id', async ({ params }) => {
    const p = await getProduct(db, params.id);
    if (!p) throw new HttpError(404, 'not_found');
    return p;
  });

  // Adds a real product from its page. Admin-only: it writes to the shared catalogue.
  route('POST', '/api/catalog/import', async ({ req }) => {
    if (!adminToken) throw new HttpError(403, 'catalog_import_disabled', 'Set CATALOG_ADMIN_TOKEN on the server.');
    if (req.headers['x-admin-token'] !== adminToken) throw new HttpError(403, 'forbidden');
    const body = validate(
      z.object({ url: z.string().url().max(2048), category: SlotEnum.optional(), style: z.string().max(40).optional() }),
      await readJson(req, 8192),
    );
    return [201, await importProduct(db, body.url, body)];
  });

  /* ----- credits ----- */

  route('GET', '/api/credits', async ({ req }) => {
    const s = await session(req, false);
    return {
      style: s ? await U.styleCredits(db, s.id) : null,
      clothsy: await U.clothsyCredits(db, clothsyDailyLimit),
    };
  });

  // Simulated pay-per-suggestion. No payment is taken.
  route('POST', '/api/credits/unlock', async ({ req }) => ({ style: await U.unlockStyleCredits(db, (await session(req)).id), charged: false }));

  /* ----- AI ----- */

  route('POST', '/api/ai/tag', async ({ req }) => {
    if (!ai.aiEnabled()) throw new HttpError(503, 'ai_disabled');
    return ai.tagGarment(await readJson(req, 8 * 1024 * 1024));
  });

  route('POST', '/api/ai/style', async ({ req }) => {
    if (!ai.aiEnabled()) throw new HttpError(503, 'ai_disabled');
    const s = await session(req, false);
    const input = await readJson(req, 8 * 1024 * 1024);
    let credits = null;
    if (s) {
      credits = await U.useStyleCredit(db, s.id);
      if (!credits) throw new HttpError(402, 'out_of_style_credits', 'No stylist sessions left today.');
    }
    return { ...(await ai.styleLook(input)), credits: credits && { style: credits } };
  });

  /* ----- Clothsy try-on ----- */

  // 1. Upload an image (person photo or garment cutout). Free; the id lasts 24 hours.
  for (const path of ['/api/person-image', '/api/image']) {
    route('POST', path, async ({ req }) => {
      requireTryOn();
      const s = await session(req, false);
      const raw = await readBody(req, MAX_UPLOAD + 64 * 1024).catch(() => {
        throw new HttpError(413, 'image_too_large');
      });
      const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData().catch(() => null);
      const file = form?.get('image');
      if (!file || typeof file === 'string') throw new HttpError(400, 'person_photo_rejected');
      if (file.size > MAX_UPLOAD) throw new HttpError(413, 'image_too_large');
      const fd = new FormData();
      fd.append('file', file, file.name || 'image.jpg');
      const { status, body } = await upstream('/images', { method: 'POST', body: fd });
      if (status >= 300) throw upstreamFail(status, body);
      await U.recordUpload(db, { id: body.id, sessionId: s?.id, kind: path === '/api/image' ? 'garment' : 'person', expiresAt: body.expiresAt });
      return { id: body.id, expiresAt: body.expiresAt };
    });
  }

  // 2. Create a try-on. Only for consented photos of adults. Duplicate requests reuse the same job.
  route('POST', '/api/try-on', async ({ req }) => {
    requireTryOn();
    const s = await session(req, false);
    const input = await readJson(req, 64 * 1024);
    if (input.consent !== true || input.adult !== true) throw new HttpError(403, 'consent_required');
    if (!(input.personImageId || input.personImageUrl) || !(input.garmentImageId || input.garmentImageUrl)) {
      throw new HttpError(400, 'invalid_body', 'Needs a person image and a garment image.');
    }
    const idemKey = U.tryOnKey(input);
    const existing = await U.findReusableJob(db, idemKey);
    if (existing) return { id: existing.id, duplicate: true };

    if (clothsyDailyLimit) {
      const c = await U.clothsyCredits(db, clothsyDailyLimit);
      if (c.usedToday >= clothsyDailyLimit) throw new HttpError(402, 'insufficient_credits', 'The team daily try-on limit is used up.');
    }
    const body = { consent: true };
    if (input.personImageUrl) body.personImageUrl = String(input.personImageUrl);
    else body.personImageId = String(input.personImageId);
    if (input.garmentImageId) body.garmentImageId = String(input.garmentImageId);
    else body.garmentImageUrl = String(input.garmentImageUrl);
    if (input.title) body.title = String(input.title).slice(0, 120);

    // Same inputs -> same Clothsy idempotency key, except after a failure (then retrying must create a new job).
    const failedBefore = await db.get("SELECT COUNT(*) AS n FROM tryon_jobs WHERE idem_key = ? AND status = 'failed'", [idemKey]);
    const { status, body: out } = await upstream('/tryons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `${idemKey.slice(0, 48)}-${Number(failedBefore?.n ?? 0)}` },
      body: JSON.stringify(body),
    });
    if (status >= 300) throw upstreamFail(status, out);
    await U.recordJob(db, { id: out.id, sessionId: s?.id, idemKey });
    return { id: out.id, duplicate: false };
  });

  // 3. Poll a try-on. A failed render is HTTP 200 with status "failed". Result URLs last 24 hours.
  route('GET', '/api/try-on/:id', async ({ params }) => {
    requireTryOn();
    if (!/^[\w-]{1,100}$/.test(params.id)) throw new HttpError(400, 'invalid_id');
    const known = await U.getJob(db, params.id);
    if (known && known.status !== 'pending') return { status: known.status, resultUrl: known.resultUrl };
    const { status, body } = await upstream(`/tryons/${params.id}`);
    if (status >= 300) throw upstreamFail(status, body);
    if (known && body.status !== 'pending') {
      // Count the shared credit exactly once, when the job first succeeds.
      if ((await U.finishJob(db, params.id, body.status, body.resultUrl)) && body.status === 'success') await U.spendClothsyCredit(db);
    }
    return { status: body.status, resultUrl: body.resultUrl, message: body.message };
  });

  /* ----- server ----- */

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes(origin) || allowedOrigins.includes('*'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, X-Admin-Token');
      res.setHeader('Access-Control-Expose-Headers', 'X-Image-Url, X-Page-Title');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    if (url.pathname === '/api/import-image') return handleImportImage(req, res);

    let pathMatched = false;
    for (const r of routes) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      try {
        const params = Object.fromEntries(Object.entries(m.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
        const out = await r.handler({ req, res, url, params });
        const [status, body] = Array.isArray(out) ? out : [200, out];
        return send(res, status, body);
      } catch (e) {
        if (e instanceof HttpError || e instanceof CatalogError || e instanceof ImportError) return fail(res, e.status, e.code, e.message !== e.code ? e.message : undefined);
        if (e?.status && e?.code) return fail(res, e.status, e.code); // userdata size errors
        if (e?.code?.startsWith?.('AI_') || e?.code === 'UNSUPPORTED_IMAGE') return fail(res, e.code === 'UNSUPPORTED_IMAGE' ? 400 : 502, e.code);
        if (e?.status === 429) return fail(res, 429, 'rate_limited');
        log.error('Unhandled error', req.method, url.pathname, e);
        return fail(res, 500, 'internal_error');
      }
    }
    return fail(res, pathMatched ? 405 : 404, pathMatched ? 'method_not_allowed' : 'not_found');
  });

  return { server, db };
}

/* ---------------- run directly ---------------- */

async function main() {
  // Keys live in .env.local (gitignored) or the shell environment.
  for (const f of ['.env.local', '.env']) if (existsSync(f)) process.loadEnvFile(f);
  const ai = await import('./ai.mjs');
  const db = await openDb();
  const seeded = await seedDemoCatalog(db);

  const env = process.env;
  const { server } = createApp({
    db,
    ai,
    clothsyKey: env.CLOTHSY_API_KEY,
    clothsyBase: env.CLOTHSY_BASE_URL,
    adminToken: env.CATALOG_ADMIN_TOKEN,
    clothsyDailyLimit: Number(env.CLOTHSY_DAILY_CREDIT_LIMIT) || 0,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  });

  if (!env.CLOTHSY_API_KEY) console.warn('CLOTHSY_API_KEY is not set: real try-ons are off (the app falls back to the simulated preview).');
  if (!ai.aiEnabled()) console.warn('ANTHROPIC_API_KEY is not set: AI tagging and the stylist fall back to simple built-in rules.');

  // Temporary-upload cleanup: expired uploads/renders, idle sessions.
  const sweep = () => U.cleanup(db).catch((e) => console.error('cleanup failed', e));
  void sweep();
  setInterval(sweep, 10 * 60e3).unref();

  const port = Number(env.PORT ?? 8787);
  server.listen(port, () => console.log(`FitLocker API on http://localhost:${port} (${db.kind}, ${seeded} demo products)`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
