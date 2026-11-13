import { rmSync } from 'node:fs';
import { Db } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';
import { ensureAppRole } from '../src/db/provision.js';
import { randomSecret, startCluster } from '../src/dev/embedded-pg.js';
import { SUPABASE_PRELUDE_SQL, TEMPLATE_DB, type PgInfo } from './support/pg-info.js';

declare module 'vitest' {
  export interface ProvidedContext {
    pg: PgInfo;
  }
}

/**
 * Runs ONCE per `vitest run`: starts a real PostgreSQL (embedded-postgres, no Docker) on a free port, creates the Supabase-like roles and the
 * application role, builds a fully migrated TEMPLATE database, and hands the connection details to the test workers. Every test file then
 * clones its own database from the template (see support/pg.ts). Tearing down stops the server and deletes its directory.
 */
export default async function setup({ provide }: { provide: <K extends 'pg'>(key: K, value: PgInfo) => void }) {
  const cluster = await startCluster({ fast: true });
  const appPassword = randomSecret();
  const admin = new Db({ url: cluster.adminUrl('postgres'), statementTimeoutMs: 0, poolMax: 2 });
  try {
    await admin.run(`CREATE DATABASE ${TEMPLATE_DB}`);
    const tpl = new Db({ url: cluster.adminUrl(TEMPLATE_DB), statementTimeoutMs: 0, poolMax: 2 });
    try {
      await tpl.script(SUPABASE_PRELUDE_SQL);
      await ensureAppRole(tpl, appPassword);
      await migrate(tpl);
    } finally {
      await tpl.close();
    }
  } finally {
    await admin.close();
  }
  provide('pg', { host: cluster.host, port: cluster.port, adminPassword: cluster.adminPassword, appPassword });
  return async () => {
    await cluster.stop();
    rmSync(cluster.dir, { recursive: true, force: true });
  };
}
