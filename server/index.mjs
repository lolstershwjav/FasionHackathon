// Minimal backend proxy for the Clothsy try-on API. No dependencies (Node 18+).
// The API key lives here, never in the browser.
//
//   CLOTHSY_API_KEY=... node server/index.mjs
//
// ⚠️ The upstream paths, field names and response shapes below are placeholders.
// Check them against https://clothsyai.fabricvton.com/docs/api before using
// real credits, and adjust the three CLOTHSY_* constants and mappers.
import http from 'node:http';
import { handleImportImage } from './importImage.mjs';

const PORT = Number(process.env.PORT ?? 8787);
const API_KEY = process.env.CLOTHSY_API_KEY;
const BASE = process.env.CLOTHSY_BASE_URL ?? 'https://clothsyai.fabricvton.com/api';
const CLOTHSY_UPLOAD_PATH = '/v1/images'; // TODO: verify
const CLOTHSY_TRYON_PATH = '/v1/try-ons'; // TODO: verify
const MAX_UPLOAD = 4 * 1024 * 1024;

if (!API_KEY) console.warn('CLOTHSY_API_KEY is not set; upstream calls will fail.');

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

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

    // 0. Add clothes from a web link (image URL or product page).
    if (url.pathname === '/api/import-image') return handleImportImage(req, res);

    // 1. Upload the person photo once. The returned id lasts 24 hours.
    if (req.method === 'POST' && url.pathname === '/api/person-image') {
      const raw = await readBody(req, MAX_UPLOAD + 64 * 1024);
      const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const file = form.get('image');
      if (!file || typeof file === 'string') return send(res, 400, { error: { code: 'photo_rejected' } });
      if (file.size > MAX_UPLOAD) return send(res, 413, { error: { code: 'image_too_large' } });
      const fd = new FormData();
      fd.append('image', file, file.name || 'person.jpg');
      const { status, body } = await upstream(CLOTHSY_UPLOAD_PATH, { method: 'POST', body: fd });
      return send(res, status, status < 300 ? { id: body.id ?? body.image_id } : body);
    }

    // 2. Create a try-on. Forward the browser's Idempotency-Key so retries are safe.
    if (req.method === 'POST' && url.pathname === '/api/try-on') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8'));
      if (input.consent !== true) return send(res, 400, { error: { code: 'consent_required' } });
      const { status, body } = await upstream(CLOTHSY_TRYON_PATH, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': req.headers['idempotency-key'] ?? crypto.randomUUID(),
        },
        body: JSON.stringify({
          person_image_id: input.personImageId,
          garment_image_url: input.garmentImageUrl,
          garment_title: input.garmentTitle,
          consent: true,
        }),
      });
      return send(res, status, status < 300 ? { id: body.id } : body);
    }

    // 3. Poll a try-on until success / failed. Result URLs expire after 24 hours.
    const m = url.pathname.match(/^\/api\/try-on\/([\w-]+)$/);
    if (req.method === 'GET' && m) {
      const { status, body } = await upstream(`${CLOTHSY_TRYON_PATH}/${m[1]}`);
      if (status >= 300) return send(res, status, body);
      return send(res, 200, {
        status: body.status,
        resultUrl: body.result_url ?? body.resultUrl,
        error: body.error,
      });
    }

    send(res, 404, { error: { code: 'not_found' } });
  } catch (e) {
    send(res, e.code === 'image_too_large' ? 413 : 500, { error: { code: e.code ?? 'server_error' } });
  }
});

server.listen(PORT, () => console.log(`Try-on proxy on http://localhost:${PORT}`));
