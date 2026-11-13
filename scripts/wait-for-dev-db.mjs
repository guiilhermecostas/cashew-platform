#!/usr/bin/env node
// `npm run dev` starts the local database and the API in parallel; the API must not boot before the database is ready.
// Waits for the marker file that `dev:db` writes once PostgreSQL accepts connections and the schema is in place.
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const marker = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'backend', 'data', 'pg.ready');
const timeoutMs = 90_000;
const started = Date.now();
while (!existsSync(marker)) {
  if (Date.now() - started > timeoutMs) {
    console.error('The local database did not become ready within 90 s. Run `npm run dev:db` on its own to see why.');
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 300));
}
