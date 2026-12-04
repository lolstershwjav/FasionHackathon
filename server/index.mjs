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
import http from 'node:http';
import { existsSync } from 'node:fs';
import { handleImportImage } from './importImage.mjs';

// Keys live in .env.local (gitignored) or the shell environment.
for (const f of ['.env.local', '.env']) if (existsSync(f)) process.loadEnvFile(f);

const { aiEnabled, styleLook, tagGarment } = await import('./ai.mjs');

const PORT = Number(process.env.PORT ?? 8787);
const API_KEY = process.env.CLOTHSY_API_KEY;
const BASE = process.env.CLOTHSY_BASE_URL ?? 'https://api.clothsyai.fabricvton.com/api/v1';
// Origins allowed to call this server from another site (e.g. the GitHub Pages build).
// Comma-separated, e.g. ALLOWED_ORIGINS=https://you.github.io
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_UPLOAD = 4 * 1024 * 1024;

if (!API_KEY) console.warn('CLOTHSY_API_KEY is not set: real try-ons are off (the app falls back to the simulated preview).');
if (!aiEnabled()) console.warn('ANTHROPIC_API_KEY is not set: AI tagging and the stylist fall back to simple built-in rules.');

const readJson = async (req, limit = 8 * 1024 * 1024) => JSON.parse((await readBody(req, limit)).toString('utf8'));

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
    headers: { Authorization: `Bearer ${API_KEY}`, ...(init.headers ?? {}) },
  });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key');
      res.setHeader('Access-Control-Expose-Headers', 'X-Image-Url, X-Page-Title');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    // Add clothes from a web link (image URL or product page).
    if (url.pathname === '/api/import-image') return handleImportImage(req, res);

    // 0. Which features are configured. The browser uses this to pick real vs fallback paths.
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return send(res, 200, { tryon: !!API_KEY, ai: aiEnabled() });
    }

    // AI: auto-tag a garment photo / style a look (optionally from an inspiration photo).
    if (req.method === 'POST' && (url.pathname === '/api/ai/tag' || url.pathname === '/api/ai/style')) {
      if (!aiEnabled()) return fail(res, 503, { code: 'AI_DISABLED' });
      const input = await readJson(req);
      try {
        const out = url.pathname === '/api/ai/tag' ? await tagGarment(input) : await styleLook(input);
        return send(res, 200, out);
      } catch (e) {
        console.error('AI error:', e.status ?? '', e.message);
        return fail(res, e.status === 429 ? 429 : 502, { code: e.code ?? 'AI_FAILED', error: e.message });
      }
    }

    // 1. Upload an image (person photo or garment cutout). Free; the id lasts 24 hours.
    if (req.method === 'POST' && (url.pathname === '/api/person-image' || url.pathname === '/api/image')) {
      const raw = await readBody(req, MAX_UPLOAD + 64 * 1024);
      const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const file = form.get('image');
      if (!file || typeof file === 'string') return fail(res, 400, { code: 'PERSON_PHOTO_REJECTED' });
      if (file.size > MAX_UPLOAD) return fail(res, 413, { code: 'IMAGE_TOO_LARGE' });
      const fd = new FormData();
      fd.append('file', file, file.name || 'image.jpg');
      const { status, body } = await upstream('/images', { method: 'POST', body: fd });
      return status < 300 ? send(res, 200, { id: body.id, expiresAt: body.expiresAt }) : fail(res, status, body);
    }

    // 2. Create a try-on. The person can be an uploaded id or a public URL, which
    //    lets us chain garments: render the top, then put the bottom on that result.
    if (req.method === 'POST' && url.pathname === '/api/try-on') {
      const input = await readJson(req, 64 * 1024);
      if (input.consent !== true) return fail(res, 403, { code: 'CONSENT_REQUIRED' });
      const body = { consent: true };
      if (input.personImageUrl) body.personImageUrl = input.personImageUrl;
      else body.personImageId = input.personImageId;
      if (input.garmentImageId) body.garmentImageId = input.garmentImageId;
      else body.garmentImageUrl = input.garmentImageUrl;
      if (input.title) body.title = String(input.title).slice(0, 120);

      const { status, body: out } = await upstream('/tryons', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': req.headers['idempotency-key'] ?? crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return status < 300 ? send(res, 200, { id: out.id }) : fail(res, status, out);
    }

    // 3. Poll a try-on. A failed render is HTTP 200 with status "failed". Result URLs last 24 hours.
    const m = url.pathname.match(/^\/api\/try-on\/([\w-]+)$/);
    if (req.method === 'GET' && m) {
      const { status, body } = await upstream(`/tryons/${m[1]}`);
      if (status >= 300) return fail(res, status, body);
      return send(res, 200, { status: body.status, resultUrl: body.resultUrl, message: body.message });
    }

    fail(res, 404, { code: 'NOT_FOUND' });
  } catch (e) {
    fail(res, e.code === 'image_too_large' ? 413 : 500, { code: e.code ?? 'INTERNAL_ERROR' });
  }
});

server.listen(PORT, () => console.log(`Try-on proxy on http://localhost:${PORT}`));
