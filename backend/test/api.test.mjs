// End-to-end API tests. Runs the whole flow on SQLite and on PostgreSQL (PGlite, in-process),
// with a fake Clothsy server and a fake AI, so no keys or network are needed.
//   npm test
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../index.mjs';
import { fromPostgres, fromSqlite } from '../db.mjs';
import { seedDemoCatalog, parseProductPage } from '../catalog.mjs';

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

/** Fake Clothsy: uploads, try-ons that succeed on the second poll. Counts calls. */
function fakeClothsy() {
  const calls = { images: 0, tryons: 0, polls: 0 };
  const jobs = new Map();
  const server = http.createServer(async (req, res) => {
    for await (const _ of req); // drain
    const json = (s, b) => (res.writeHead(s, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(b)));
    if (req.headers.authorization !== 'Bearer test-key') return json(401, { error: 'bad key', code: 'INVALID_API_KEY' });
    if (req.method === 'POST' && req.url === '/images') return calls.images++, json(201, { id: `img_${calls.images}`, expiresAt: new Date(Date.now() + 864e5).toISOString() });
    if (req.method === 'POST' && req.url === '/tryons') {
      calls.tryons++;
      const key = req.headers['idempotency-key'];
      if (!jobs.has(key)) jobs.set(key, { id: `tryon_${jobs.size + 1}`, polls: 0 });
      return json(202, { id: jobs.get(key).id, status: 'pending' });
    }
    const m = req.url.match(/^\/tryons\/(.+)$/);
    if (m) {
      calls.polls++;
      const job = [...jobs.values()].find((j) => j.id === m[1]);
      if (!job) return json(404, { error: 'nope', code: 'NOT_FOUND' });
      job.polls++;
      return json(200, job.polls >= 2 ? { id: job.id, status: 'success', resultUrl: `https://cdn.example/${job.id}.jpg` } : { id: job.id, status: 'pending' });
    }
    json(404, {});
  });
  return { server, calls };
}

const fakeAi = {
  aiEnabled: () => true,
  tagGarment: async () => ({ isClothing: true, name: 'Test tee', slot: 'top' }),
  styleLook: async ({ closet }) => ({
    reply: 'ok',
    outfitName: 'Test look',
    selection: { top: closet[0]?.id ?? null, bottom: null, shoes: null, hat: null, bag: null },
    shopPicks: [],
    inspirationPieces: [],
  }),
};

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));

/** Same keys (recursively, first array element) as the published fixture: the contract the frontend codes against. */
function assertShape(actual, expected, path = 'body') {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path} should be an array`);
    if (expected.length && actual.length) assertShape(actual[0], expected[0], `${path}[0]`);
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', `${path} should be an object`);
    // Wardrobe items are free-form documents: only their required fields are part of the contract.
    const keys = 'owned' in expected && 'slot' in expected ? ['id', 'name', 'slot', 'owned', 'color'] : Object.keys(expected);
    for (const k of keys) {
      assert.ok(k in actual, `${path}.${k} missing`);
      // Records (string -> number maps) can have any keys; only check the type.
      if (!['styles', 'stores', 'colors', 'sizes'].includes(k)) assertShape(actual[k], expected[k], `${path}.${k}`);
    }
  }
}

for (const dialect of ['sqlite', 'postgres']) {
  describe(`API on ${dialect}`, () => {
    let base, app, clothsy, clothsyUrl, token, db;
    const call = async (method, path, body, headers = {}) => {
      const r = await fetch(base + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    before(async () => {
      db = dialect === 'sqlite' ? await fromSqlite(':memory:') : await fromPostgres(new PGlite(), async () => {});
      await seedDemoCatalog(db);
      clothsy = fakeClothsy();
      clothsyUrl = await listen(clothsy.server);
      app = createApp({ db, ai: fakeAi, clothsyKey: 'test-key', clothsyBase: clothsyUrl, adminToken: 'admin', clothsyDailyLimit: 5, log: { error() {} } });
      base = await listen(app.server);
    });
    after(() => {
      app.server.close();
      clothsy.server.close();
    });

    test('status matches the fixture', async () => {
      const r = await call('GET', '/api/status');
      assert.equal(r.status, 200);
      assert.equal(r.body.db, dialect);
      assertShape(r.body, fixture('status'));
    });

    test('user routes need a session', async () => {
      const r = await call('GET', '/api/me/state');
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'no_session');
    });

    test('create session', async () => {
      const r = await call('POST', '/api/session');
      assert.equal(r.status, 201);
      assert.ok(r.body.token.length > 30);
      token = r.body.token;
    });

    test('catalog search + filters', async () => {
      const all = await call('GET', '/api/catalog?limit=500');
      assert.equal(all.status, 200);
      assertShape(all.body, fixture('catalog'));
      assert.ok(all.body.total >= 25);
      assert.match(all.body.freshness.label, /Demo/);
      assert.ok(all.body.items.every((p) => p.source === 'demo'));

      const jeans = await call('GET', '/api/catalog?q=jeans');
      assert.ok(jeans.body.items.length >= 3);
      assert.ok(jeans.body.items.every((p) => p.category === 'bottom'));

      const cheapShoes = await call('GET', '/api/catalog?category=shoes&maxPrice=70&sort=price-asc');
      assert.ok(cheapShoes.body.items.length >= 2);
      assert.ok(cheapShoes.body.items.every((p) => p.category === 'shoes' && p.price <= 70));
      const prices = cheapShoes.body.items.map((p) => p.price);
      assert.deepEqual(prices, [...prices].sort((a, b) => a - b));

      const filtered = await call('GET', '/api/catalog?store=Sole%20Shop&brand=courtline&style=classic');
      assert.ok(filtered.body.items.length >= 1);
      assert.ok(filtered.body.items.every((p) => p.brand === 'Courtline' && p.style === 'classic'));

      const byColor = await call('GET', '/api/catalog?color=white,black&minPrice=10');
      assert.ok(byColor.body.items.every((p) => ['White', 'Black'].includes(p.colorName)));

      const one = await call('GET', '/api/catalog/shop-1');
      assert.equal(one.body.name, 'Straight-leg jeans');
      assert.equal((await call('GET', '/api/catalog/nope')).status, 404);
    });

    test('catalog import is admin-only', async () => {
      const r = await call('POST', '/api/catalog/import', { url: 'https://example.com/p' });
      assert.equal(r.status, 403);
    });

    test('wardrobe, outfits and preferences persist', async () => {
      const item = { id: 't-1', name: 'Black tee', slot: 'top', owned: true, color: '#111111', rarity: 0, wears: 3 };
      const outfit = { id: 'o-1', name: 'Rainy', selection: { top: 't-1', bottom: null, shoes: null, hat: null, bag: null } };
      const prefs = { styles: { minimal: 2 }, stores: {}, colors: { Black: 1 }, prices: [42] };

      const first = await call('PUT', '/api/me/state', { items: [item], outfits: [outfit], preferences: prefs });
      assert.equal(first.status, 200);
      assertShape(first.body, fixture('state'));

      assert.equal((await call('PUT', '/api/wardrobe/t-2', { ...item, id: 't-2', name: 'White tee' })).status, 200);
      assert.equal((await call('PUT', '/api/wardrobe/t-3', { ...item, id: 'mismatch' })).status, 400);
      assert.equal((await call('PUT', '/api/wardrobe/t-3', { id: 't-3' })).status, 400);
      assert.equal((await call('PUT', '/api/outfits/o-1', { ...outfit, name: 'Rainy day' })).status, 200);
      assert.equal((await call('PUT', '/api/me/preferences', { ...prefs, prices: [42, 60] })).status, 200);
      assert.equal((await call('PUT', '/api/me/profile', { sizes: { top: 'M' }, budget: 80 })).status, 200);

      // "Reload": read everything back.
      const s = await call('GET', '/api/me/state');
      assert.deepEqual(s.body.items.map((i) => i.id).sort(), ['t-1', 't-2']);
      assert.equal(s.body.items.find((i) => i.id === 't-1').wears, 3); // extra fields are kept
      assert.equal(s.body.outfits[0].name, 'Rainy day');
      assert.deepEqual(s.body.preferences.prices, [42, 60]);
      assert.equal(s.body.profile.budget, 80);

      assert.equal((await call('DELETE', '/api/wardrobe/t-2')).status, 200);
      assert.equal((await call('DELETE', '/api/wardrobe/t-2')).status, 404);
      assert.deepEqual((await call('GET', '/api/wardrobe')).body.items.map((i) => i.id), ['t-1']);

      // Replace-all drops what the client no longer has.
      await call('PUT', '/api/me/state', { items: [], outfits: [] });
      assert.equal((await call('GET', '/api/me/state')).body.items.length, 0);
    });

    test('feedback', async () => {
      assert.equal((await call('POST', '/api/feedback', { itemId: 'shop-1', kind: 'save', weight: 3 })).status, 201);
      assert.equal((await call('POST', '/api/feedback', { itemId: 'shop-1', kind: 'nonsense' })).status, 400);
      const list = await call('GET', '/api/feedback');
      assert.equal(list.body.items[0].kind, 'save');
    });

    test('stylist spends credits, simulated unlock adds more', async () => {
      const body = { prompt: 'date night', closet: [{ id: 'x', name: 'Tee', slot: 'top', owned: true }], shop: [] };
      const first = await call('POST', '/api/ai/style', body);
      assert.equal(first.status, 200);
      assertShape(first.body, fixture('style'));
      assert.equal(first.body.credits.style.left, 9);
      for (let i = 0; i < 9; i++) await call('POST', '/api/ai/style', body);
      const out = await call('POST', '/api/ai/style', body);
      assert.equal(out.status, 402);
      assert.equal(out.body.error.code, 'out_of_style_credits');
      const unlock = await call('POST', '/api/credits/unlock');
      assert.equal(unlock.body.style.left, 10);
      assert.equal(unlock.body.charged, false);
      assert.equal((await call('POST', '/api/ai/style', body)).status, 200);
    });

    test('try-on: consent, dedupe, job status and shared credit counter', async () => {
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'me.jpg');
      const up = await fetch(`${base}/api/person-image`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
      assert.equal(up.id, 'img_1');

      const req = { personImageId: up.id, garmentImageUrl: 'https://cdn.example/tee.png', title: 'Tee', consent: true };
      assert.equal((await call('POST', '/api/try-on', req)).status, 403); // adult not confirmed
      const a = await call('POST', '/api/try-on', { ...req, adult: true });
      const b = await call('POST', '/api/try-on', { ...req, adult: true }); // double tap
      assert.equal(a.status, 200);
      assert.equal(b.body.id, a.body.id);
      assert.equal(b.body.duplicate, true);
      assert.equal(clothsy.calls.tryons, 1);

      assert.equal((await call('GET', `/api/try-on/${a.body.id}`)).body.status, 'pending');
      const done = await call('GET', `/api/try-on/${a.body.id}`);
      assert.equal(done.body.status, 'success');
      const pollsBefore = clothsy.calls.polls;
      await call('GET', `/api/try-on/${a.body.id}`); // cached, no upstream call, no second credit
      assert.equal(clothsy.calls.polls, pollsBefore);

      const credits = await call('GET', '/api/credits');
      assert.equal(credits.body.clothsy.usedToday, 1);
      assertShape(credits.body, fixture('credits'));

      // Delete my photos forgets uploads and renders.
      const del = await call('DELETE', '/api/me/photos');
      assert.equal(del.body.uploads, 1);
      assert.equal(del.body.renders, 1);
    });

    test('unknown routes and wrong methods', async () => {
      assert.equal((await call('GET', '/api/nope')).status, 404);
      assert.equal((await call('PATCH', '/api/catalog')).status, 405);
    });

    test('deleting the session removes everything', async () => {
      await call('PUT', '/api/wardrobe/t-9', { id: 't-9', name: 'Tee', slot: 'top', owned: true, color: '#000' });
      assert.equal((await call('DELETE', '/api/me')).status, 200);
      assert.equal((await call('GET', '/api/me/state')).status, 401);
    });
  });
}

test('try-on is refused without a Clothsy key', async () => {
  const db = await fromSqlite(':memory:');
  const app = createApp({ db, ai: fakeAi, log: { error() {} } });
  const base = await listen(app.server);
  const r = await fetch(`${base}/api/try-on`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, 'tryon_disabled');
  app.server.close();
});

test('CORS only for allowed origins', async () => {
  const db = await fromSqlite(':memory:');
  const app = createApp({ db, ai: fakeAi, allowedOrigins: ['https://team.github.io'] });
  const base = await listen(app.server);
  const ok = await fetch(`${base}/api/catalog`, { method: 'OPTIONS', headers: { Origin: 'https://team.github.io' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://team.github.io');
  const no = await fetch(`${base}/api/catalog`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(no.headers.get('access-control-allow-origin'), null);
  app.server.close();
});

test('product pages: JSON-LD and Open Graph parsing', () => {
  const jsonLd = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList' },
      {
        '@type': 'Product',
        name: 'Organic Cotton Crew Tee',
        image: ['/img/tee.jpg'],
        brand: { '@type': 'Brand', name: 'Everyday Co' },
        color: 'Navy',
        hasVariant: [{ '@type': 'Product', size: 'S' }, { '@type': 'Product', size: 'M' }],
        offers: { '@type': 'Offer', price: '28.00', priceCurrency: 'eur', availability: 'https://schema.org/InStock' },
      },
    ],
  })}</script></head></html>`;
  const p = parseProductPage(jsonLd, 'https://shop.example.com/p/tee');
  assert.equal(p.name, 'Organic Cotton Crew Tee');
  assert.equal(p.imageUrl, 'https://shop.example.com/img/tee.jpg');
  assert.equal(p.price, 28);
  assert.equal(p.currency, 'EUR');
  assert.equal(p.brand, 'Everyday Co');
  assert.deepEqual(p.sizes, ['S', 'M']);
  assert.deepEqual(p.colors, ['Navy']);
  assert.equal(p.available, true);

  const og = `<meta property="og:title" content="Wool Beanie &amp; Scarf"><meta property="og:image" content="https://cdn.x/b.jpg">
    <meta property="product:price:amount" content="19.5"><meta property="og:site_name" content="Knit Shop">`;
  const q = parseProductPage(og, 'https://knit.example/b');
  assert.equal(q.name, 'Wool Beanie & Scarf');
  assert.equal(q.price, 19.5);
  assert.equal(q.store, 'Knit Shop');

  const soldOut = parseProductPage(
    `<script type="application/ld+json">{"@type":"Product","name":"X","offers":{"price":5,"availability":"https://schema.org/OutOfStock"}}</script>`,
    'https://a.example/x',
  );
  assert.equal(soldOut.available, false);
});
