// Storage with one small interface: all / get / run (async), `?` placeholders.
//
//   DATABASE_URL unset            -> SQLite file at SQLITE_PATH (default backend/data/fitlocker.db)
//   DATABASE_URL=sqlite::memory:  -> in-memory SQLite (tests)
//   DATABASE_URL=postgres://...   -> PostgreSQL, e.g. Supabase (use this on hosts with no persistent disk)
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

const toPgParams = (sql) => {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
};

/** Wraps anything with query(sql, params) -> { rows, rowCount|affectedRows } (pg Pool, PGlite). */
export async function fromPostgres(client, close = () => client.end?.()) {
  await (client.exec ? client.exec(SCHEMA) : client.query(SCHEMA));
  const q = (sql, params = []) => client.query(toPgParams(sql), params);
  return {
    kind: 'postgres',
    all: async (sql, params) => (await q(sql, params)).rows,
    get: async (sql, params) => (await q(sql, params)).rows[0],
    run: async (sql, params) => {
      const r = await q(sql, params);
      return { changes: r.rowCount ?? r.affectedRows ?? 0 };
    },
    close,
  };
}

export async function fromSqlite(file) {
  const { DatabaseSync } = await import('node:sqlite');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  return {
    kind: 'sqlite',
    all: async (sql, params = []) => db.prepare(sql).all(...params),
    get: async (sql, params = []) => db.prepare(sql).get(...params),
    run: async (sql, params = []) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
}

export async function openDb(url = process.env.DATABASE_URL) {
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    const { default: pg } = await import('pg');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    const pool = new pg.Pool({ connectionString: url, max: 5, ssl: local ? false : { rejectUnauthorized: false } });
    return fromPostgres(pool, () => pool.end());
  }
  const file = url?.startsWith('sqlite:') ? url.slice(7) : (process.env.SQLITE_PATH ?? 'backend/data/fitlocker.db');
  return fromSqlite(file);
}

export const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);
export const parse = (s, fallback) => {
  try {
    return s == null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
};
