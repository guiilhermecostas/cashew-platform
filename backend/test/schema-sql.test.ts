import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertSchemaCurrent, migrate, pendingMigrations } from '../src/db/migrate.js';
import { migrations } from '../src/db/migrations/index.js';
import { generateSchemaSql } from '../src/db/schema-sql.js';
import { ensureAppRole } from '../src/db/provision.js';
import { inject } from 'vitest';
import { makeApp } from './helpers.js';
import { catalog } from './support/catalog.js';
import { createEmptyDatabase } from './support/pg.js';

/** database/schema.sql is generated from the migrations; these tests make drift between the two impossible. */
const SCHEMA_FILE = fileURLToPath(new URL('../../database/schema.sql', import.meta.url));
const schemaSql = () => readFileSync(SCHEMA_FILE, 'utf8');

describe('database/schema.sql', () => {
  it('is exactly what the generator produces from the migrations (run: npm run db:schema)', () => {
    expect(schemaSql()).toBe(generateSchemaSql());
  });

  it('creates exactly the same database as running the migrations: tables, columns, types, defaults, constraints, indexes, triggers, RLS, policies, grants', async () => {
    const viaMigrations = await createEmptyDatabase();
    const viaFile = await createEmptyDatabase();
    await ensureAppRole(viaMigrations.admin, inject('pg').appPassword); // roles are cluster-wide: already there, kept in step
    await migrate(viaMigrations.admin);
    await viaFile.admin.script(schemaSql());

    const expected = await catalog(viaMigrations.admin);
    expect(expected.columns.length).toBeGreaterThan(150);
    expect(expected.rls.length).toBe(49); // 24 baseline + 3 staff console + fee_rules + the USDT payouts table + acquirer_credentials + the 6 notification / campaign tables + mbway_charges + staff_invites + team_invites + webhook_attempts + chargebacks + chargeback_events + reserves + reserve_events + face_verifications + pix_charges + staff_resets + push_subscriptions + push_outbox
    expect(await catalog(viaFile.admin)).toEqual(expected);
  });

  it('lists every migration in schema_migrations, so the app does not ask for them again', async () => {
    const db = await createEmptyDatabase();
    await db.admin.script(schemaSql());
    expect((await catalog(db.admin)).migrations).toEqual(migrations.map((m) => m.id).sort());
    expect(await pendingMigrations(db.app)).toEqual([]);
    await assertSchemaCurrent(db.app);
  });

  it('can be pasted twice: the second run changes nothing (idempotent)', async () => {
    const db = await createEmptyDatabase();
    await db.admin.script(schemaSql());
    const before = await catalog(db.admin);
    await db.admin.script(schemaSql());
    expect(await catalog(db.admin)).toEqual(before);
  });

  it('refuses to run before the application role exists, with an instruction instead of a half-built schema', async () => {
    const db = await createEmptyDatabase();
    // a role that does not exist is simulated by a schema file whose role check is pointed elsewhere
    const broken = schemaSql().replaceAll("rolname = 'cashew_app'", "rolname = 'cashew_app_missing'");
    await expect(db.admin.script(broken)).rejects.toThrow(/app-role\.sql first/);
    expect(await db.admin.all("SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).toEqual([]); // the transaction rolled everything back
  });

  it('lets the app boot on a database created from the file without running any migration', async () => {
    const db = await createEmptyDatabase();
    await db.admin.script(schemaSql());
    const before = await db.admin.all('SELECT id, applied_at FROM schema_migrations ORDER BY id');
    const { app } = await makeApp({}, { database: db });
    try {
      expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
      expect(await db.admin.all('SELECT id, applied_at FROM schema_migrations ORDER BY id')).toEqual(before); // untouched: no row added, none rewritten
    } finally {
      await app.close();
    }
  });
});
