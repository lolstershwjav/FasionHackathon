// Minimal backend proxy for the Clothsy try-on API. No dependencies (Node 18+).
// The API key lives here, never in the browser.
//
//   CLOTHSY_API_KEY=clothsy_live_... node server/index.mjs
//
// Matches https://clothsyai.fabricvton.com/docs/api (checked 2026-12):
//   POST /images            multipart field "file" -> { id: "img_...", expiresAt }
//   POST /tryons            JSON { personImageId|personImageUrl, garmentImageId|garmentImageUrl, title?, consent:true }
//                           header Idempotency-Key (required) -> 202 { id, status:"pending", pollUrl }
//   GET  /tryons/{id}       -> { id, status: pending|success|failed, resultUrl, message? }
//   errors                  -> { error: "...", code: "UPPER_SNAKE" }
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { handleImportImage } from './importImage.mjs';

// Keys live in .env.local (gitignored) or the shell environment.
for (const f of ['.env.local', '.env']) if (existsSync(f)) process.loadEnvFile(f);

const { aiEnabled, aiProviders, styleLook, tagGarment } = await import('./ai.mjs');
const { syncEnabled, createWardrobe, readWardrobe, writeWardrobe } = await import('./wardrobeSync.mjs');

const PORT = Number(process.env.PORT ?? 8787);
const API_KEY = process.env.CLOTHSY_API_KEY;
const BASE = process.env.CLOTHSY_BASE_URL ?? 'https://api.clothsyai.fabricvton.com/api/v1';
// Origins allowed to call this server from another site (e.g. the GitHub Pages build).
// Comma-separated, e.g. ALLOWED_ORIGINS=https://you.github.io
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_UPLOAD = 4 * 1024 * 1024;
const MAX_SYNC = 20 * 1024 * 1024;
const DAY = 864e5;
const limit = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
};
const TRY_ON_DAILY_LIMIT = limit('CLOTHSY_DAILY_CREDIT_LIMIT', 24);
const AI_DAILY_LIMIT = limit('AI_DAILY_REQUEST_LIMIT', 120);
const paidRequests = new Map();
const counters = new Map();
const handles = new Map();
const renderTimes = []; // seconds per successful try-on since start, for the log
const digest = (value) => createHash('sha256').update(value).digest();
const matches = (expected, offered) => Boolean(expected) && timingSafeEqual(digest(expected), digest(offered ?? ''));
const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9._~-]{1,2000}$/.test(value);
const httpsUrl = (value) => {
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
};

function take(key, max, windowMs) {
  const now = Date.now();
  const bucket = counters.get(key);
  if (!bucket || bucket.until <= now) {
    if (counters.size > 5000) return false;
    counters.set(key, { count: 1, until: now + windowMs });
    return true;
  }
  if (bucket.count >= max) return false;
  bucket.count++;
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const map of [counters, paidRequests, handles]) {
    for (const [key, entry] of map) if (entry.until <= now) map.delete(key);
  }
}, 60_000).unref();

function rateLimited(res, seconds = 60) {
  res.setHeader('Retry-After', String(seconds));
  return fail(res, 429, { code: 'RATE_LIMITED' });
}

function checkImage(file) {
  return file.arrayBuffer().then((buffer) => {
    const bytes = Buffer.from(buffer);
    if (file.type === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (file.type === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    return false;
  });
}

if (!API_KEY) console.warn('CLOTHSY_API_KEY is not set: real try-ons are off (the app falls back to the simulated preview).');
if (!aiEnabled()) console.warn('No ANTHROPIC_API_KEY or GEMINI_API_KEY: AI tagging and the stylist fall back to simple built-in rules.');

const readJson = async (req, max = 8 * 1024 * 1024) => {
  const contents = await readBody(req, max);
  try {
    const value = JSON.parse(contents.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw Object.assign(new Error('Invalid JSON object'), { code: 'invalid_json' });
  }
};

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

// Normalise Clothsy's { error, code } into the { error: { code, message } } shape the browser expects.
const fail = (res, status, body) =>
  send(res, status, { error: { code: (body?.code ?? 'server_error').toLowerCase(), message: body?.error } });

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('too large'), { code: 'image_too_large' });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function upstream(path, init = {}) {
  const r = await fetch(BASE + path, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${API_KEY}`, ...(init.headers ?? {}) },
  });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body, retryAfter: r.headers.get('retry-after') };
}

function providerFailure(res, response) {
  console.warn(`[try-on] Clothsy error ${response.status}: ${response.body?.code ?? '?'} ${response.body?.error ?? ''}`);
  if (response.retryAfter) res.setHeader('Retry-After', response.retryAfter);
  return fail(res, response.status, response.body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    const origin = req.headers.origin;
    res.setHeader('Cache-Control', 'no-store');
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return fail(res, 403, { code: 'ORIGIN_DENIED' });
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, Authorization');
      res.setHeader('Access-Control-Expose-Headers', 'X-Image-Url, X-Page-Title, Retry-After');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const peer = req.socket.remoteAddress;
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return send(res, 200, { tryon: !!API_KEY, ai: aiEnabled(), aiProviders: aiProviders(), sync: syncEnabled });
    }

    if (url.pathname === '/api/import-image') {
      if (!take(`import:${peer}`, 24, 60_000)) return rateLimited(res);
      return handleImportImage(req, res);
    }

    if (url.pathname === '/api/wardrobe' || url.pathname === '/api/wardrobe/session') {
      if (!syncEnabled) return fail(res, 503, { code: 'SYNC_DISABLED' });
      if (!take(`sync:${peer}`, 30, 60_000)) return rateLimited(res);
      if (req.method === 'POST' && url.pathname.endsWith('/session')) {
        const { invite } = await readJson(req, 2048);
        if (typeof invite !== 'string' || !matches(process.env.WARDROBE_INVITE, invite)) return fail(res, 401, { code: 'UNAUTHORIZED' });
        return send(res, 201, { key: createWardrobe() });
      }
      if (url.pathname === '/api/wardrobe' && ['GET', 'PUT'].includes(req.method)) {
        const key = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
        const current = readWardrobe(key);
        if (!current) return fail(res, 401, { code: 'UNAUTHORIZED' });
        if (req.method === 'GET') {
          return send(res, 200, { revision: current.revision, snapshot: current.snapshot ? JSON.parse(current.snapshot) : null });
        }
        const { revision, snapshot } = await readJson(req, MAX_SYNC);
        if (!Number.isSafeInteger(revision) || revision < 0 || snapshot?.format !== 'fitlocker-wardrobe'
          || snapshot.version !== 1 || !Array.isArray(snapshot.items) || !Array.isArray(snapshot.outfits)
          || !Array.isArray(snapshot.wearHistory) || !snapshot.prefs) return fail(res, 400, { code: 'INVALID_BACKUP' });
        const wardrobe = { format: snapshot.format, version: snapshot.version, items: snapshot.items, outfits: snapshot.outfits,
          wearHistory: snapshot.wearHistory, prefs: snapshot.prefs };
        if (!writeWardrobe(key, revision, wardrobe)) return fail(res, 409, { code: 'SYNC_CONFLICT' });
        return send(res, 200, { revision: revision + 1 });
      }
    }

    // AI: auto-tag a garment photo / style a look (optionally from an inspiration photo).
    if (req.method === 'POST' && (url.pathname === '/api/ai/tag' || url.pathname === '/api/ai/style')) {
      if (!aiEnabled()) return fail(res, 503, { code: 'AI_DISABLED' });
      if (!take(`ai:${peer}`, 20, 60_000) || !take('ai:daily', AI_DAILY_LIMIT, DAY)) return rateLimited(res);
      const input = await readJson(req);
      try {
        const out = url.pathname === '/api/ai/tag' ? await tagGarment(input) : await styleLook(input);
        return send(res, 200, out);
      } catch (e) {
        return fail(res, e.status === 429 ? 429 : 502, { code: 'AI_FAILED' });
      }
    }

    if (url.pathname.startsWith('/api/try-on') || ['/api/person-image', '/api/image'].includes(url.pathname)) {
      if (!API_KEY) return fail(res, 503, { code: 'UNAVAILABLE' });
    }

    if (req.method === 'POST' && (url.pathname === '/api/person-image' || url.pathname === '/api/image')) {
      if (!take(`upload:${peer}`, 16, 60_000)) return rateLimited(res);
      const raw = await readBody(req, MAX_UPLOAD + 64 * 1024);
      const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData().catch(() => null);
      const file = form?.get('image');
      if (!file || typeof file === 'string') return fail(res, 400, { code: 'IMAGE_REJECTED' });
      if (file.size > MAX_UPLOAD) return fail(res, 413, { code: 'IMAGE_TOO_LARGE' });
      if (!await checkImage(file)) return fail(res, 415, { code: 'UNSUPPORTED_IMAGE' });
      const fd = new FormData();
      fd.append('file', file, file.type === 'image/png' ? 'image.png' : 'image.jpg');
      const outcome = await upstream('/images', { method: 'POST', body: fd });
      if (outcome.status >= 300) return providerFailure(res, outcome);
      if (!validId(outcome.body.id)) return fail(res, 502, { code: 'UNAVAILABLE' });
      console.log(`[try-on] uploaded ${url.pathname === '/api/person-image' ? 'person photo' : 'garment image'} (${Math.round(file.size / 1024)} KB, free)`);
      return send(res, 200, { id: outcome.body.id, expiresAt: outcome.body.expiresAt });
    }

    if (req.method === 'POST' && url.pathname === '/api/try-on') {
      if (!take(`try-on:${peer}`, 30, 60_000)) return rateLimited(res);
      const input = await readJson(req, 64 * 1024);
      if (input.consent !== true) return fail(res, 403, { code: 'CONSENT_REQUIRED' });
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !/^[a-zA-Z0-9._~-]{8,128}$/.test(key)) return fail(res, 400, { code: 'INVALID_IDEMPOTENCY_KEY' });
      const validReference = (id, url) => id === undefined ? httpsUrl(url) : url === undefined && validId(id);
      if (!validReference(input.personImageId, input.personImageUrl) || !validReference(input.garmentImageId, input.garmentImageUrl)) {
        console.warn('[try-on] rejected: person or garment image reference is missing or not a public https URL');
        return fail(res, 400, { code: 'INVALID_IMAGE_URL' });
      }
      const body = {
        consent: true, personImageId: input.personImageId, personImageUrl: input.personImageUrl,
        garmentImageId: input.garmentImageId, garmentImageUrl: input.garmentImageUrl,
        title: typeof input.title === 'string' ? input.title.slice(0, 120) : undefined,
      };
      const payload = JSON.stringify(body);
      const fingerprint = digest(payload).toString('hex');
      let entry = paidRequests.get(key);
      if (entry && entry.fingerprint !== fingerprint) return fail(res, 409, { code: 'IDEMPOTENCY_CONFLICT' });
      if (!entry) {
        if (!take(`create:${peer}`, 6, 60_000)) return rateLimited(res);
        if (!take('clothsy:daily', TRY_ON_DAILY_LIMIT, DAY)) {
          console.warn(`[try-on] daily credit limit reached (${TRY_ON_DAILY_LIMIT}); raise CLOTHSY_DAILY_CREDIT_LIMIT to allow more`);
          return fail(res, 429, { code: 'DAILY_LIMIT' });
        }
        console.log(`[try-on] starting a try-on (${input.title ?? 'untitled'})`);
        entry = { fingerprint, until: Date.now() + DAY };
        paidRequests.set(key, entry);
      }
      if (!entry.pending) {
        entry.pending = upstream('/tryons', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: payload,
        }).then((outcome) => {
          if (outcome.status < 300 && validId(outcome.body.id) && !entry.handle) {
            entry.handle = randomUUID();
            handles.set(entry.handle, { id: outcome.body.id, until: entry.until, startedAt: Date.now() });
          }
          return outcome;
        });
      }
      let outcome;
      try {
        outcome = await entry.pending;
      } finally {
        if (!entry.handle) entry.pending = undefined;
      }
      if (outcome.status >= 300) return providerFailure(res, outcome);
      if (!entry.handle) return fail(res, 502, { code: 'UNAVAILABLE' });
      return send(res, 202, { id: entry.handle });
    }

    const match = url.pathname.match(/^\/api\/try-on\/([\w-]+)$/);
    if (req.method === 'GET' && match) {
      const job = handles.get(match[1]);
      if (!job || job.until <= Date.now()) return fail(res, 404, { code: 'EXPIRED' });
      if (!take(`poll:${peer}`, 60, 60_000)) return rateLimited(res);
      const outcome = await upstream(`/tryons/${encodeURIComponent(job.id)}`);
      if (outcome.status >= 300) return providerFailure(res, outcome);
      const { status, resultUrl, message, resultExpiresAt } = outcome.body;
      if ((status === 'success' || status === 'failed') && !job.done) {
        job.done = true;
        const seconds = (Date.now() - job.startedAt) / 1000;
        if (status === 'success') {
          renderTimes.push(seconds);
          const avg = renderTimes.reduce((a, b) => a + b, 0) / renderTimes.length;
          console.log(`[try-on] finished: success in ${seconds.toFixed(1)}s (1 credit used) | average ${avg.toFixed(1)}s over ${renderTimes.length}`);
        }
      }
      if (status === 'failed') console.warn(`[try-on] finished: failed, credit refunded. ${message ?? ''}`);
      if (!['pending', 'processing', 'success', 'failed'].includes(status) || (status === 'success' && !httpsUrl(resultUrl))) {
        return fail(res, 502, { code: 'UNAVAILABLE' });
      }
      return send(res, 200, { status, resultUrl, message, expiresAt: resultExpiresAt });
    }

    fail(res, 404, { code: 'NOT_FOUND' });
  } catch (e) {
    console.error(`[server] ${req.method} ${req.url?.split('?')[0]} failed:`, e.name, e.code ?? '', e.message);
    const status = e.code === 'image_too_large' ? 413 : e.code === 'invalid_json' ? 400
      : e.name === 'TimeoutError' ? 504 : e instanceof TypeError ? 502 : 500;
    fail(res, status, { code: status >= 500 ? 'UNAVAILABLE' : e.code });
  }
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.listen(PORT, () => console.log(`Try-on proxy on http://localhost:${PORT}`));
