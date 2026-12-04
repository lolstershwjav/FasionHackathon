import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const { WARDROBE_DB_PATH, WARDROBE_INVITE } = process.env;
const db = WARDROBE_DB_PATH && WARDROBE_INVITE ? new DatabaseSync(WARDROBE_DB_PATH) : null;
db?.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS wardrobe_snapshots (
    credential TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0,
    snapshot TEXT
  );
`);
export const syncEnabled = Boolean(db);
const hash = (token) => createHash('sha256').update(token).digest('hex');

export function createWardrobe() {
  const key = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO wardrobe_snapshots (credential) VALUES (?)').run(hash(key));
  return key;
}

export function readWardrobe(key) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(key)) return null;
  return db.prepare('SELECT revision, snapshot FROM wardrobe_snapshots WHERE credential = ?').get(hash(key)) ?? null;
}

export function writeWardrobe(key, revision, snapshot) {
  return db.prepare('UPDATE wardrobe_snapshots SET snapshot = ?, revision = revision + 1 WHERE credential = ? AND revision = ?')
    .run(JSON.stringify(snapshot), hash(key), revision).changes === 1;
}
