// Catalogue maintenance from the command line (uses the same DATABASE_URL as the server).
//
//   npm run catalog -- import <product-page-url> [more urls] [--category top|bottom|shoes|hat|bag] [--style minimal]
//   npm run catalog -- verify      re-check every verified product's price + availability
//   npm run catalog -- list        print the catalogue with its freshness label
//
// Only import from shops whose terms allow it (or that you have permission for).
import { existsSync } from 'node:fs';
import { openDb } from '../db.mjs';
import { importProduct, searchCatalog, seedDemoCatalog, verifyCatalog } from '../catalog.mjs';

for (const f of ['.env.local', '.env']) if (existsSync(f)) process.loadEnvFile(f);

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest.splice(i, 2)[1] : undefined;
};
const db = await openDb();
await seedDemoCatalog(db);

if (cmd === 'import') {
  const category = flag('category');
  const style = flag('style');
  if (!rest.length) throw new Error('Give at least one product page URL.');
  for (const url of rest) {
    try {
      const p = await importProduct(db, url, { category, style });
      console.log(`ok   ${p.id}  ${p.category.padEnd(6)} ${p.currency} ${p.price}  ${p.name}  (${p.store})`);
    } catch (e) {
      console.log(`FAIL ${url}  ${e.code ?? e.message}`);
      process.exitCode = 1;
    }
  }
} else if (cmd === 'verify') {
  for (const r of await verifyCatalog(db)) {
    console.log(r.ok ? `ok   ${r.id}  ${r.previousPrice} -> ${r.price}${r.available ? '' : '  (sold out)'}` : `FAIL ${r.id}  ${r.error}`);
  }
} else if (cmd === 'list') {
  const { items, freshness } = await searchCatalog(db, { limit: 500, includeUnavailable: '1' });
  for (const p of items) console.log(`${p.source.padEnd(8)} ${p.id.padEnd(16)} ${p.category.padEnd(6)} ${String(p.price).padStart(7)} ${p.name}`);
  console.log(`\n${freshness.label}`);
} else {
  console.log('Usage: npm run catalog -- import <url...> [--category slot] [--style s] | verify | list');
}
await db.close();
