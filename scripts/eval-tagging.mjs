// Compare garment-tagging models on the same photos: tags side by side, plus tokens and cost.
// This makes real API calls: about 1 cent per photo on Opus 5.5, far less on Haiku / Gemini Flash-Lite.
//
//   node scripts/eval-tagging.mjs [photo folder] [--models claude-opus-5-5,claude-haiku-5-5]
//
// Default folder: public/demo. Use clean garment photos (JPEG/PNG), ideally the white-background
// cutouts the Scan tab produces. Judge the output by eye: does each model get slot, name, colour,
// pattern, season and style right? If the cheaper model matches on your photos, set
// AI_TAG_MODEL to it (for example AI_TAG_MODEL=gemini-3.5-flash-lite).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';

// Same keys as the server: .env.local or .env, then the shell. Load them before ai.mjs reads them.
for (const f of ['.env.local', '.env']) if (existsSync(f)) process.loadEnvFile(f);
const { modelUsable, tagGarmentUncached, usageTotals } = await import('../server/ai.mjs');

const args = process.argv.slice(2);
const modelsFlag = args.indexOf('--models');
const wanted = modelsFlag >= 0
  ? args[modelsFlag + 1].split(',')
  : ['claude-opus-5-5', 'gemini-3.5-flash-lite', 'claude-haiku-5-5'];
const folder = args.find((a, i) => !a.startsWith('--') && i !== modelsFlag + 1) ?? 'public/demo';

const models = wanted.filter(modelUsable);
for (const m of wanted.filter((m) => !modelUsable(m))) console.warn(`Skipping ${m}: no API key for its provider.`);
if (!models.length) {
  console.error('Set ANTHROPIC_API_KEY and/or GEMINI_API_KEY first.');
  process.exit(1);
}

const files = (await readdir(folder)).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
if (!files.length) {
  console.error(`No JPEG or PNG photos in ${folder}.`);
  process.exit(1);
}
console.log(`${files.length} photos x ${models.length} models\n`);

const FIELDS = ['slot', 'name', 'colorName', 'pattern', 'season', 'style', 'warmth', 'isClothing'];
const rows = [];
for (const file of files) {
  const bytes = await readFile(path.join(folder, file));
  const type = /\.png$/i.test(file) ? 'image/png' : 'image/jpeg';
  const image = `data:${type};base64,${bytes.toString('base64')}`;
  const row = { file };
  for (const model of models) {
    const t0 = Date.now();
    try {
      const tags = await tagGarmentUncached(image, model);
      row[model] = { ...tags, seconds: ((Date.now() - t0) / 1000).toFixed(1) };
    } catch (e) {
      row[model] = { error: e.code ?? e.message };
    }
  }
  rows.push(row);
}

console.log('\n=== Tags ===');
for (const row of rows) {
  console.log(`\n${row.file}`);
  console.table(Object.fromEntries(models.map((m) => [m, Object.fromEntries(
    [...FIELDS, 'seconds', 'error'].filter((f) => row[m][f] !== undefined).map((f) => [f, row[m][f]]))])));
}

console.log('\n=== Agreement with the first model ===');
for (const model of models.slice(1)) {
  for (const f of FIELDS) {
    const same = rows.filter((r) => !r[models[0]].error && !r[model].error && r[models[0]][f] === r[model][f]).length;
    console.log(`${model} ${f}: ${same}/${rows.length}`);
  }
}

console.log('\n=== Cost ===');
console.table(Object.fromEntries(Object.entries(usageTotals).map(([k, t]) => [k, {
  calls: t.calls, 'avg in': Math.round(t.input / t.calls), 'avg out': Math.round(t.output / t.calls),
  'avg $/photo': (t.cost / t.calls).toFixed(5), 'per 1000 photos': `$${((t.cost / t.calls) * 1000).toFixed(2)}`,
}])));
