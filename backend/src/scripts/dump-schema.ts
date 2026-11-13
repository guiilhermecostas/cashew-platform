/**
 * Regenerates database/schema.sql from the migrations (never edit that file by hand).
 *   npm run db:schema            write the file
 *   npm run db:schema -- --check exit 1 when the committed file is out of date (writes nothing)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSchemaSql } from '../db/schema-sql.js';

const target = fileURLToPath(new URL('../../../database/schema.sql', import.meta.url));
const sql = generateSchemaSql();

if (process.argv.includes('--check')) {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== sql) {
    console.error('database/schema.sql is out of date: run `npm run db:schema`.');
    process.exit(1);
  }
  console.log('database/schema.sql is up to date.');
} else {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, sql);
  console.log('Wrote database/schema.sql');
}
