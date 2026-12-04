-- FitLocker schema. Portable: runs unchanged on SQLite and PostgreSQL (Supabase).
-- Times are ISO-8601 text (sortable), booleans are 0/1 integers, lists/objects are JSON text.

CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT UNIQUE NOT NULL,
  created_at  TEXT NOT NULL,
  last_seen   TEXT NOT NULL
);

-- The user's closet (owned clothes + items they added from a link). data = Item JSON.
CREATE TABLE IF NOT EXISTS wardrobe_items (
  session_id  TEXT NOT NULL,
  id          TEXT NOT NULL,
  data        TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);

CREATE TABLE IF NOT EXISTS outfits (
  session_id  TEXT NOT NULL,
  id          TEXT NOT NULL,
  data        TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);

-- preferences = learned affinities; profile = sizes, budget, etc.
CREATE TABLE IF NOT EXISTS profiles (
  session_id   TEXT PRIMARY KEY,
  preferences  TEXT NOT NULL,
  profile      TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,
  weight      DOUBLE PRECISION NOT NULL,
  created_at  TEXT NOT NULL
);

-- Shopping catalog. source = 'demo' (illustrative) or 'verified' (imported from a real product page).
CREATE TABLE IF NOT EXISTS products (
  id           TEXT PRIMARY KEY,
  category     TEXT NOT NULL,
  name         TEXT NOT NULL,
  image_url    TEXT,
  price        DOUBLE PRECISION,
  currency     TEXT NOT NULL,
  brand        TEXT,
  store        TEXT,
  url          TEXT,
  sizes        TEXT NOT NULL,
  colors       TEXT NOT NULL,
  color_hex    TEXT NOT NULL,
  color_name   TEXT,
  style        TEXT,
  rarity       INTEGER NOT NULL,
  available    INTEGER NOT NULL,
  source       TEXT NOT NULL,
  verified_at  TEXT,
  search_text  TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- Credit counters. scope 'clothsy' = shared team try-on credits; 'style:<session>' = stylist sessions.
CREATE TABLE IF NOT EXISTS credits (
  scope  TEXT NOT NULL,
  day    TEXT NOT NULL,
  used   INTEGER NOT NULL,
  bonus  INTEGER NOT NULL,
  PRIMARY KEY (scope, day)
);

-- Try-on jobs, for status, duplicate-request handling and credit counting.
CREATE TABLE IF NOT EXISTS tryon_jobs (
  id          TEXT PRIMARY KEY,
  session_id  TEXT,
  idem_key    TEXT NOT NULL,
  status      TEXT NOT NULL,
  result_url  TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tryon_jobs_idem ON tryon_jobs (idem_key);

-- Temporary uploads at Clothsy (they expire after 24 h); tracked so we can clean up references.
CREATE TABLE IF NOT EXISTS uploads (
  id          TEXT PRIMARY KEY,
  session_id  TEXT,
  kind        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
