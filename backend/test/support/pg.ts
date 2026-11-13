import { randomBytes } from 'node:crypto';
import { afterAll, inject } from 'vitest';
import { Db } from '../../src/db/client.js';
import { SUPABASE_PRELUDE_SQL, TEMPLATE_DB } from './pg-info.js';

const info = () => inject('pg');
const urlFor = (user: string, password: string, database: string) =>
  `postgres://${user}:${encodeURIComponent(password)}@${info().host}:${info().port}/${database}`;

export const adminUrl = (database: string) => urlFor('postgres', info().adminPassword, database);
export const appUrl = (database: string) => urlFor('cashew_app', info().appPassword, database);

const dbs: Db[] = [];
const created: string[] = [];
let control: Db | null = null;
const controlDb = () => (control ??= new Db({ url: adminUrl('postgres'), poolMax: 2, statementTimeoutMs: 0, idleTimeoutMs: 1_000 }));

/** Registers a Db so it is closed when the test file ends. */
export function track<T extends Db>(db: T): T {
  dbs.push(db);
  return db;
}

export interface TestDatabase {
  name: string;
  /** The application role: what the server uses (least privilege, subject to RLS and the append-only rules). */
  app: Db;
  /** The superuser of the throw-away cluster: for tests that must do what the application role cannot (tamper with history, inspect grants). */
  admin: Db;
  /** A new pooled connection to the SAME database as the application role (a second server instance: real concurrent connections). */
  connectApp(opts?: { poolMax?: number }): Db;
  /** The application secrets of the data in this database: every server instance on it must share them (set by `makeApp`). */
  secrets?: { ENCRYPTION_KEY: string; PASSWORD_PEPPER: string };
}

function wrap(name: string): TestDatabase {
  created.push(name);
  const connectApp = (opts: { poolMax?: number } = {}) =>
    track(new Db({ url: appUrl(name), poolMax: opts.poolMax ?? 8, idleTimeoutMs: 2_000, statementTimeoutMs: 20_000 }));
  const admin = track(new Db({ url: adminUrl(name), poolMax: 3, idleTimeoutMs: 2_000, statementTimeoutMs: 0 }));
  return { name, app: connectApp(), admin, connectApp };
}

/** A fresh, fully migrated database cloned from the template (~0.2 s). Dropped, with its connections, when the test file ends. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `t_${randomBytes(6).toString('hex')}`;
  for (let attempt = 1; ; attempt++) {
    try {
      await controlDb().run(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DB} STRATEGY file_copy`);
      break;
    } catch (e) {
      // Another worker is cloning the template at this very moment: wait and retry.
      if (attempt >= 8 || (e as { code?: string }).code !== '55006') throw e;
      await new Promise((r) => setTimeout(r, 100 * attempt));
    }
  }
  return wrap(name);
}

/** A completely EMPTY database (no tables) that has the Supabase-like starting point: Data API roles and their default privileges. */
export async function createEmptyDatabase(): Promise<TestDatabase> {
  const name = `e_${randomBytes(6).toString('hex')}`;
  await controlDb().run(`CREATE DATABASE ${name} TEMPLATE template0`);
  const db = wrap(name);
  await db.admin.script(SUPABASE_PRELUDE_SQL);
  return db;
}

afterAll(async () => {
  await Promise.allSettled(dbs.splice(0).map((d) => d.close()));
  if (created.length || control) {
    const c = controlDb();
    for (const n of created.splice(0)) await c.run(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`).catch(() => undefined);
    await c.close();
    control = null;
  }
});
