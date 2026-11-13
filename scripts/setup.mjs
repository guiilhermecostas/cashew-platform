#!/usr/bin/env node
// Creates backend/.env from backend/.env.example with fresh random secrets (never overwrites an existing file's secrets).
// The local database: DATABASE_URL (role cashew_app) and DATABASE_ADMIN_URL (postgres) point at the embedded PostgreSQL that `npm run dev:db`
// starts on 127.0.0.1:54329, with random passwords. An existing backend/.env that predates PostgreSQL gets the two lines added.
// The frontend needs no variables: frontend/.env.example is documentation only (copy it to frontend/.env.local if you need API_TARGET).
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'backend', '.env');
const PORT = 54329;
const pw = () => randomBytes(24).toString('base64url');
const localUrls = () => ({
  app: `postgresql://cashew_app:${pw()}@127.0.0.1:${PORT}/cashew`,
  admin: `postgresql://postgres:${pw()}@127.0.0.1:${PORT}/cashew`,
});

if (existsSync(target)) {
  let env = readFileSync(target, 'utf8');
  if (/^DATABASE_URL=\S/m.test(env)) {
    console.log('backend/.env already exists and has DATABASE_URL — leaving it untouched.');
    process.exit(0);
  }
  const u = localUrls();
  const hadSqlite = /^DATABASE_PATH=/m.test(env);
  env = env
    .replace(/^DATABASE_PATH=.*\n?/m, '')
    .replace(/^DATABASE_URL=.*\n?/m, '')
    .replace(/^DATABASE_ADMIN_URL=.*\n?/m, '');
  env = `${env.trimEnd()}\n\n# Local PostgreSQL (npm run dev:db): role cashew_app for the server, postgres for the one-off tools.\nDATABASE_URL=${u.app}\nDATABASE_ADMIN_URL=${u.admin}\n`;
  writeFileSync(target, env, { mode: 0o600 });
  console.log(
    `Added DATABASE_URL and DATABASE_ADMIN_URL (local PostgreSQL) to backend/.env${hadSqlite ? ' and removed DATABASE_PATH (the old file database is no longer used; backend/data/cashew.db is left untouched)' : ''}.`,
  );
  process.exit(0);
}
const example = readFileSync(resolve(root, 'backend', '.env.example'), 'utf8');
const u = localUrls();
const out = example
  .replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
  .replace(/^PASSWORD_PEPPER=.*$/m, `PASSWORD_PEPPER=${randomBytes(48).toString('base64url')}`)
  .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${u.app}`)
  .replace(/^DATABASE_ADMIN_URL=.*$/m, `DATABASE_ADMIN_URL=${u.admin}`);
writeFileSync(target, out, { mode: 0o600 });
console.log('Created backend/.env with new secrets and a local database URL (file mode 600). Keep it out of version control.');
