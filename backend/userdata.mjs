// Per-user data: anonymous sessions, wardrobe, outfits, profile + preferences, feedback,
// credit counters, try-on jobs and temporary-upload bookkeeping.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { now, parse, today } from './db.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/* ---------------- sessions ----------------
 * No accounts: the browser gets a random bearer token on first visit and keeps it.
 * Only the token's hash is stored.
 */

export async function createSession(db) {
  const token = randomBytes(32).toString('base64url');
  const id = randomUUID();
  const t = now();
  await db.run('INSERT INTO sessions (id, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?)', [id, sha256(token), t, t]);
  return { id, token };
}

export async function sessionFromToken(db, token) {
  if (!token || token.length > 200) return null;
  const row = await db.get('SELECT id, last_seen FROM sessions WHERE token_hash = ?', [sha256(token)]);
  if (!row) return null;
  // Touch at most once an hour.
  if (Date.now() - Date.parse(row.last_seen) > 3600e3) await db.run('UPDATE sessions SET last_seen = ? WHERE id = ?', [now(), row.id]);
  return { id: row.id };
}

/** Deletes everything stored for a session. */
export async function deleteSession(db, sessionId) {
  for (const table of ['wardrobe_items', 'outfits', 'profiles', 'feedback', 'tryon_jobs', 'uploads']) {
    await db.run(`DELETE FROM ${table} WHERE session_id = ?`, [sessionId]);
  }
  await db.run('DELETE FROM credits WHERE scope = ?', [`style:${sessionId}`]);
  await db.run('DELETE FROM sessions WHERE id = ?', [sessionId]);
}

/* ---------------- wardrobe + outfits (stored as JSON documents) ---------------- */

const DOC_TABLES = { wardrobe: 'wardrobe_items', outfits: 'outfits' };
const MAX_DOC = 3 * 1024 * 1024; // scanned cutouts are data URLs

export async function listDocs(db, kind, sessionId) {
  const rows = await db.all(`SELECT data FROM ${DOC_TABLES[kind]} WHERE session_id = ? ORDER BY updated_at ASC, id ASC`, [sessionId]);
  return rows.map((r) => parse(r.data, null)).filter(Boolean);
}

export async function putDoc(db, kind, sessionId, doc) {
  const data = JSON.stringify(doc);
  if (data.length > MAX_DOC) throw Object.assign(new Error('too large'), { code: 'item_too_large', status: 413 });
  await db.run(
    `INSERT INTO ${DOC_TABLES[kind]} (session_id, id, data, updated_at) VALUES (?, ?, ?, ?) ` +
      'ON CONFLICT (session_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
    [sessionId, doc.id, data, now()],
  );
  return doc;
}

export async function deleteDoc(db, kind, sessionId, id) {
  return (await db.run(`DELETE FROM ${DOC_TABLES[kind]} WHERE session_id = ? AND id = ?`, [sessionId, id])).changes > 0;
}

/* ---------------- profile + preferences ---------------- */

export const EMPTY_PREFS = { styles: {}, stores: {}, colors: {}, prices: [] };
export const EMPTY_PROFILE = { displayName: null, sizes: {}, budget: null };

export async function getProfile(db, sessionId) {
  const row = await db.get('SELECT preferences, profile FROM profiles WHERE session_id = ?', [sessionId]);
  return { preferences: parse(row?.preferences, EMPTY_PREFS), profile: parse(row?.profile, EMPTY_PROFILE) };
}

export async function updateProfile(db, sessionId, { preferences, profile }) {
  const cur = await getProfile(db, sessionId);
  const next = { preferences: preferences ?? cur.preferences, profile: profile ? { ...cur.profile, ...profile } : cur.profile };
  await db.run(
    'INSERT INTO profiles (session_id, preferences, profile, updated_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT (session_id) DO UPDATE SET preferences = excluded.preferences, profile = excluded.profile, updated_at = excluded.updated_at',
    [sessionId, JSON.stringify(next.preferences), JSON.stringify(next.profile), now()],
  );
  return next;
}

/* ---------------- feedback ---------------- */

export const FEEDBACK_KINDS = ['view', 'tap', 'like', 'dislike', 'save', 'render', 'wear', 'shop_click', 'purchase'];

export async function addFeedback(db, sessionId, { itemId, kind, weight }) {
  const row = { id: randomUUID(), itemId: String(itemId).slice(0, 120), kind, weight: Number.isFinite(weight) ? weight : 1, createdAt: now() };
  await db.run('INSERT INTO feedback (id, session_id, item_id, kind, weight, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    row.id, sessionId, row.itemId, row.kind, row.weight, row.createdAt,
  ]);
  return row;
}

export async function listFeedback(db, sessionId, limit = 100) {
  const rows = await db.all(
    'SELECT id, item_id, kind, weight, created_at FROM feedback WHERE session_id = ? ORDER BY created_at DESC LIMIT ?',
    [sessionId, limit],
  );
  return rows.map((r) => ({ id: r.id, itemId: r.item_id, kind: r.kind, weight: Number(r.weight), createdAt: r.created_at }));
}

/* ---------------- credits ----------------
 * style:<session>  stylist sessions per user per day (FREE_STYLES_PER_DAY + demo-unlocked bonus)
 * clothsy          shared team counter of Clothsy try-on credits actually spent
 */

export const FREE_STYLES_PER_DAY = 10;

async function counter(db, scope, day) {
  await db.run('INSERT INTO credits (scope, day, used, bonus) VALUES (?, ?, 0, 0) ON CONFLICT (scope, day) DO NOTHING', [scope, day]);
  const r = await db.get('SELECT used, bonus FROM credits WHERE scope = ? AND day = ?', [scope, day]);
  return { used: Number(r.used), bonus: Number(r.bonus) };
}

export async function styleCredits(db, sessionId) {
  const day = today();
  const c = await counter(db, `style:${sessionId}`, day);
  return { day, used: c.used, bonus: c.bonus, free: FREE_STYLES_PER_DAY, left: FREE_STYLES_PER_DAY + c.bonus - c.used };
}

/** Atomically spends one stylist credit. Returns the new balance, or null if none are left. */
export async function useStyleCredit(db, sessionId) {
  const day = today();
  await counter(db, `style:${sessionId}`, day);
  const r = await db.run('UPDATE credits SET used = used + 1 WHERE scope = ? AND day = ? AND used < bonus + ?', [
    `style:${sessionId}`, day, FREE_STYLES_PER_DAY,
  ]);
  return r.changes ? styleCredits(db, sessionId) : null;
}

/** Demo pay-per-suggestion: adds 10 sessions for today. No payment is taken. */
export async function unlockStyleCredits(db, sessionId, amount = 10) {
  const day = today();
  await counter(db, `style:${sessionId}`, day);
  await db.run('UPDATE credits SET bonus = bonus + ? WHERE scope = ? AND day = ?', [amount, `style:${sessionId}`, day]);
  return styleCredits(db, sessionId);
}

export async function clothsyCredits(db, dailyLimit) {
  const day = today();
  const c = await counter(db, 'clothsy', day);
  const total = await db.get("SELECT SUM(used) AS n FROM credits WHERE scope = 'clothsy'");
  return { day, usedToday: c.used, usedTotal: Number(total?.n ?? 0), dailyLimit: dailyLimit || null };
}

export async function spendClothsyCredit(db) {
  const day = today();
  await counter(db, 'clothsy', day);
  await db.run("UPDATE credits SET used = used + 1 WHERE scope = 'clothsy' AND day = ?", [day]);
}

/* ---------------- try-on jobs ----------------
 * The same person image + garment within 24 h maps to the same job, so a double tap or a
 * retried request never spends a second credit. A failed job can be retried.
 */

const JOB_TTL_MS = 24 * 3600e3;

export const tryOnKey = (input) =>
  sha256(
    JSON.stringify([
      input.personImageId ?? null, input.personImageUrl ?? null, input.garmentImageId ?? null, input.garmentImageUrl ?? null,
    ]),
  );

export async function findReusableJob(db, idemKey) {
  const row = await db.get(
    "SELECT id, status, result_url FROM tryon_jobs WHERE idem_key = ? AND status <> 'failed' AND expires_at > ? ORDER BY created_at DESC",
    [idemKey, now()],
  );
  return row ? { id: row.id, status: row.status, resultUrl: row.result_url ?? undefined } : null;
}

export async function recordJob(db, { id, sessionId, idemKey }) {
  const t = Date.now();
  await db.run(
    'INSERT INTO tryon_jobs (id, session_id, idem_key, status, result_url, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT (id) DO NOTHING',
    [id, sessionId ?? null, idemKey, 'pending', null, new Date(t).toISOString(), new Date(t + JOB_TTL_MS).toISOString()],
  );
}

export async function getJob(db, id) {
  const r = await db.get('SELECT id, status, result_url FROM tryon_jobs WHERE id = ?', [id]);
  return r ? { id: r.id, status: r.status, resultUrl: r.result_url ?? undefined } : null;
}

/** Moves a job out of 'pending'. Returns true only for the call that made the transition (count credits once). */
export async function finishJob(db, id, status, resultUrl) {
  const r = await db.run("UPDATE tryon_jobs SET status = ?, result_url = ? WHERE id = ? AND status = 'pending'", [status, resultUrl ?? null, id]);
  return r.changes > 0;
}

/* ---------------- uploads + cleanup ---------------- */

export async function recordUpload(db, { id, sessionId, kind, expiresAt }) {
  const exp = expiresAt && !Number.isNaN(Date.parse(expiresAt)) ? new Date(expiresAt).toISOString() : new Date(Date.now() + JOB_TTL_MS).toISOString();
  await db.run(
    'INSERT INTO uploads (id, session_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
    [id, sessionId ?? null, kind, now(), exp],
  );
}

/** Forgets a session's uploads and renders (the user pressed "Delete my photos"). */
export async function forgetPhotos(db, sessionId) {
  const u = await db.run('DELETE FROM uploads WHERE session_id = ?', [sessionId]);
  const j = await db.run('DELETE FROM tryon_jobs WHERE session_id = ?', [sessionId]);
  return { uploads: u.changes, renders: j.changes };
}

/** Periodic sweep: expired uploads and renders, and sessions idle for 180 days. */
export async function cleanup(db) {
  const t = now();
  const uploads = (await db.run('DELETE FROM uploads WHERE expires_at <= ?', [t])).changes;
  const jobs = (await db.run('DELETE FROM tryon_jobs WHERE expires_at <= ?', [t])).changes;
  const idle = await db.all('SELECT id FROM sessions WHERE last_seen <= ?', [new Date(Date.now() - 180 * 864e5).toISOString()]);
  for (const s of idle) await deleteSession(db, s.id);
  await db.run("DELETE FROM credits WHERE scope LIKE 'style:%' AND day < ?", [new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)]);
  return { uploads, jobs, sessions: idle.length };
}
