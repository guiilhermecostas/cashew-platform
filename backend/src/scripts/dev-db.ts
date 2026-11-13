/**
 * LOCAL DEVELOPMENT DATABASE: a real PostgreSQL started from Node (no Docker, no system install), persisted in backend/data/pg.
 *   npm run dev:db          (`npm run dev` starts it for you)
 *
 * It listens on 127.0.0.1 only, on the port of DATABASE_URL (default 54329). The first start creates the cluster, the application role
 * (cashew_app, password from DATABASE_URL), the database and the schema; every start applies pending migrations as the admin role.
 * Reads backend/.env (DATABASE_URL and DATABASE_ADMIN_URL: `npm run setup` writes both). Refuses anything but a local address.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Db } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { ensureAppRole } from '../db/provision.js';
import { parseDatabaseUrl } from '../config/env.js';
import { startCluster } from '../dev/embedded-pg.js';

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);
const dataDir = fileURLToPath(new URL('../../data/pg', import.meta.url));
const READY_FILE = fileURLToPath(new URL('../../data/pg.ready', import.meta.url));

const app = process.env.DATABASE_URL ? parseDatabaseUrl(process.env.DATABASE_URL) : null;
if (!app) {
  console.error('DATABASE_URL is not set in backend/.env. Run `npm run setup` (it writes it for the local database).');
  process.exit(1);
}
if (!LOCAL.has(app.host)) {
  // A remote database (for instance a Supabase project used from this machine) is not ours to start: let `npm run dev` carry on without it.
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(READY_FILE, 'remote\n');
  console.log('[dev:db] DATABASE_URL points at a remote database: no local PostgreSQL is started.');
  process.exit(0);
}
const admin = process.env.DATABASE_ADMIN_URL ? parseDatabaseUrl(process.env.DATABASE_ADMIN_URL) : null;
if (!admin || !LOCAL.has(admin.host)) {
  console.error(
    'DATABASE_ADMIN_URL (the local postgres user) is not set in backend/.env. Run `npm run setup` or add it by hand (docs/environment.md).',
  );
  process.exit(1);
}
if (app.user !== 'cashew_app' || admin.user !== 'postgres' || app.database !== admin.database) {
  console.error('DATABASE_URL must use the user cashew_app and DATABASE_ADMIN_URL the user postgres, both on the same database.');
  process.exit(1);
}
const port = Number(app.port || 54329);
if (Number(admin.port || 54329) !== port) {
  console.error('DATABASE_URL and DATABASE_ADMIN_URL must use the same port.');
  process.exit(1);
}

rmSync(READY_FILE, { force: true });
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const first = !existsSync(`${dataDir}/PG_VERSION`);
const cluster = await startCluster({ dir: dataDir, port, adminPassword: admin.password, quiet: true });

const shutdown = async (signal: string) => {
  console.log(`\n[dev:db] ${signal}: stopping PostgreSQL`);
  rmSync(READY_FILE, { force: true });
  await cluster.stop();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

const control = new Db({ url: cluster.adminUrl('postgres'), poolMax: 1, statementTimeoutMs: 0 });
try {
  const exists = await control.one('SELECT 1 FROM pg_database WHERE datname = ?', app.database);
  if (!exists) await control.run(`CREATE DATABASE "${app.database.replace(/"/g, '""')}"`);
} finally {
  await control.close();
}
const db = new Db({ url: cluster.adminUrl(app.database), poolMax: 1, statementTimeoutMs: 0 });
try {
  await ensureAppRole(db, app.password); // idempotent: also keeps the password in step with DATABASE_URL
  const applied = await migrate(db);
  if (applied.length) console.log(`[dev:db] applied migrations: ${applied.join(', ')}`);
} finally {
  await db.close();
}
writeFileSync(READY_FILE, `${new Date().toISOString()}\n`);
console.log(
  `[dev:db] PostgreSQL ready on 127.0.0.1:${port} (database "${app.database}", ${first ? 'new cluster created' : 'existing data'}, data in backend/data/pg)`,
);
// The cluster is a child process: keep this one alive until it is stopped.
setInterval(() => undefined, 1 << 30);
