#!/usr/bin/env node
// Pre-compresses the built web app (frontend/dist) with Brotli and gzip, next to each original (file.js -> file.js.br, file.js.gz).
// The backend serves them straight from disk (@fastify/static `preCompressed`), so compression costs no CPU at request time.
// Only text formats are compressed; images, fonts (woff2 is already compressed) and files that would not shrink are skipped.
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { readdirSync, readFileSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
const COMPRESSIBLE = /\.(?:html|js|mjs|css|svg|json|txt|xml|map|webmanifest)$/i;
const MIN_BYTES = 512;

let files = 0;
let rawBytes = 0;
let brBytes = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(?:br|gz)$/.test(name))
      unlinkSync(p); // stale output of an earlier run
    else if (COMPRESSIBLE.test(name) && st.size >= MIN_BYTES) {
      const data = readFileSync(p);
      const br = brotliCompressSync(data, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length },
      });
      const gz = gzipSync(data, { level: 9 });
      if (br.length < data.length) writeFileSync(`${p}.br`, br);
      if (gz.length < data.length) writeFileSync(`${p}.gz`, gz);
      files++;
      rawBytes += data.length;
      brBytes += Math.min(br.length, data.length);
    }
  }
};
walk(root);
console.log(`precompress: ${files} files, ${(rawBytes / 1024).toFixed(0)} KiB -> ${(brBytes / 1024).toFixed(0)} KiB (brotli)`);
