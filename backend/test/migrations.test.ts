import { describe, expect, inject, it } from 'vitest';
import { Db } from '../src/db/client.js';
import { assertSchemaCurrent, migrate, pendingMigrations } from '../src/db/migrate.js';
import { migrations } from '../src/db/migrations/index.js';
import { ensureAppRole } from '../src/db/provision.js';
import { catalog } from './support/catalog.js';
import { adminUrl, createEmptyDatabase } from './support/pg.js';

const ALL = migrations.map((m) => m.id);

describe('migrator', () => {
  it('applies every migration to an empty database, once, and records them', async () => {
    const db = await createEmptyDatabase();
    await ensureAppRole(db.admin, inject('pg').appPassword);
    expect(await migrate(db.admin)).toEqual(ALL);
    expect((await catalog(db.admin)).migrations).toEqual([...ALL].sort());
    expect(await migrate(db.admin)).toEqual([]); // idempotent
  });

  it('two migrators started at the same moment apply each migration exactly once (advisory lock) and neither fails', async () => {
    const db = await createEmptyDatabase();
    await ensureAppRole(db.admin, inject('pg').appPassword);
    const adminB = new Db({ url: adminUrl(db.name), statementTimeoutMs: 0, poolMax: 2 });
    try {
      const [a, b] = await Promise.all([migrate(db.admin), migrate(adminB)]);
      expect([...a, ...b].sort()).toEqual([...ALL].sort()); // the union is every migration, with no duplicates
      expect((await db.admin.all('SELECT id FROM schema_migrations')).length).toBe(ALL.length);
    } finally {
      await adminB.close();
    }
  });

  it('the application role can see what is pending, but cannot change the schema itself', async () => {
    const db = await createEmptyDatabase();
    await ensureAppRole(db.admin, inject('pg').appPassword);
    expect(await pendingMigrations(db.app)).toEqual(ALL); // no schema_migrations table yet: everything is pending
    await expect(assertSchemaCurrent(db.app)).rejects.toThrow(/not up to date.*0001_init/s);
    await expect(migrate(db.app)).rejects.toThrow(/permission denied/);
    await migrate(db.admin);
    expect(await pendingMigrations(db.app)).toEqual([]);
    await assertSchemaCurrent(db.app);
    await expect(db.app.script('CREATE TABLE evil (x int)')).rejects.toThrow(/permission denied/);
    await expect(db.app.script('DROP TABLE accounts')).rejects.toThrow(/must be owner/);
  });
});
