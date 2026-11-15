#!/usr/bin/env node
// Bundle budget (docs/performance.md): fails when the code a first visit must download grows past the limits in bundle-budget.json.
//
//   npm run check:budget -w @cashew/frontend            checks frontend/dist (run `npm run build` first)
//   node scripts/check-bundle-budget.mjs <dist-folder>  checks another build
//
// "Initial" = what index.html loads before anything runs: the entry script, its modulepreload'ed chunks and the stylesheets. Sizes are Brotli (what the
// server sends): the precompressed `.br` files when present, otherwise computed here. Every other chunk (a page that loads on demand) has its own cap.
import { brotliCompressSync, constants } from 'node:zlib';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(process.argv[2] ?? join(here, '..', 'dist'));
const budget = JSON.parse(readFileSync(join(here, '..', 'bundle-budget.json'), 'utf8'));
if (!existsSync(join(dist, 'index.html'))) {
  console.error(`check:budget: ${dist}/index.html not found. Build first (npm run build).`);
  process.exit(2);
}

const kb = (n) => Math.round((n / 1024) * 10) / 10;
const brotliSize = (file) => {
  const br = `${file}.br`;
  if (existsSync(br)) return statSync(br).size;
  return brotliCompressSync(readFileSync(file), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length;
};

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const refs = (re) => [...html.matchAll(re)].map((m) => m[1]).filter((h) => h.startsWith('/assets/'));
const initialJs = [
  ...new Set([...refs(/<script[^>]+type="module"[^>]+src="([^"]+)"/g), ...refs(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g)]),
];
const initialCss = [...new Set(refs(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g))];
const entry = initialJs.find((f) => /\/index-[\w-]+\.js$/.test(f)) ?? initialJs[0];

const size = (href) => brotliSize(join(dist, href));
const initialJsBr = initialJs.reduce((s, f) => s + size(f), 0);
const initialCssBr = initialCss.reduce((s, f) => s + size(f), 0);
const entryBr = size(entry);

const all = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => ({ file: `/assets/${f}`, br: size(`/assets/${f}`) }))
  .sort((a, b) => b.br - a.br);
const lazy = all.filter((c) => !initialJs.includes(c.file));

const failures = [];
const check = (label, value, max) => {
  const ok = value <= max;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(34)} ${String(kb(value)).padStart(7)} KB  (budget ${kb(max)} KB)`);
  if (!ok) failures.push(`${label}: ${kb(value)} KB > ${kb(max)} KB`);
};
console.log(`Bundle budget for ${dist} (Brotli):`);
check('entry chunk', entryBr, budget.entryKB * 1024);
check('initial JavaScript (all chunks)', initialJsBr, budget.initialJsKB * 1024);
check('initial CSS', initialCssBr, budget.initialCssKB * 1024);
for (const c of lazy)
  if (c.br > budget.lazyChunkKB * 1024) check(`on-demand chunk ${c.file.split('/').pop()}`, c.br, budget.lazyChunkKB * 1024);
console.log(
  `Largest chunks: ${all
    .slice(0, 8)
    .map((c) => `${c.file.split('/').pop()} ${kb(c.br)} KB${initialJs.includes(c.file) ? ' (initial)' : ''}`)
    .join(', ')}`,
);
if (failures.length) {
  console.error(
    `\ncheck:budget failed:\n - ${failures.join('\n - ')}\nSee docs/performance.md: lazy-load the new code or, if the growth is intended, raise the budget in frontend/bundle-budget.json in the same change.`,
  );
  process.exit(1);
}
