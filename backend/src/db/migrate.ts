import type { Db } from './client.js';
import { migrations } from './migrations/index.js';

/** Bookkeeping table. Created by the migrator and by database/schema.sql (which also records the baseline as applied). */
export const MIGRATIONS_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)';
/** Two migrators (two instances, a script and a boot) never run at once: the loser waits, then finds everything applied. */
const MIGRATION_LOCK = 'cashew.schema_migrations';

/**
 * Applies pending migrations in order, each in its own transaction, under a transaction-scoped advisory lock. Idempotent.
 * Needs a role that may create objects (the owner / admin role) — NOT the application role.
 */
export async function migrate(db: Db): Promise<string[]> {
  const applied: string[] = [];
  for (const m of migrations) {
    await db.tx(async () => {
      // The lock comes FIRST - before the bookkeeping table is even created: two runners that start together would otherwise both run
      // CREATE TABLE IF NOT EXISTS and collide in the catalog (duplicate key in pg_type). Transaction-scoped, so it is pooler-safe.
      await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', MIGRATION_LOCK);
      await db.script(MIGRATIONS_TABLE_SQL);
      if (await db.one('SELECT 1 FROM schema_migrations WHERE id = ?', m.id)) return;
      await db.script(m.sql);
      await db.run('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)', m.id, new Date().toISOString());
      applied.push(m.id);
    });
  }
  return applied;
}

/** Migrations of this build that the database has not recorded yet. Works with the application role (it may read schema_migrations). */
export async function pendingMigrations(db: Db): Promise<string[]> {
  let done: Set<string>;
  try {
    done = new Set((await db.all<{ id: string }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  } catch (e) {
    if ((e as { code?: string }).code === '42P01')
      done = new Set(); // the table does not exist: nothing was ever applied
    else throw e;
  }
  return migrations.map((m) => m.id).filter((id) => !done.has(id));
}

/** The server never changes the schema itself (its role cannot): it refuses to start on a database that is not at the schema it was built for. */
export async function assertSchemaCurrent(db: Db): Promise<void> {
  const pending = await pendingMigrations(db);
  if (pending.length)
    throw new Error(
      `The database schema is not up to date (missing: ${pending.join(', ')}). ` +
        'Create it from database/schema.sql (new database) or run `npm run migrate` with DATABASE_ADMIN_URL (see database/README.md).',
    );
}
