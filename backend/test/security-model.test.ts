import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APPEND_ONLY_TABLES, DATA_API_ROLES } from '../src/db/migrations/0001_init.js';
import { ALL_APP_GRANTS as APP_GRANTS } from '../src/db/migrations/grants.js';
import { approvedUser, makeApp, tamper, type TestCtx } from './helpers.js';

/**
 * The database is the last line of defence: whatever the application code does (or a bug lets it do), the role it connects as, Row Level Security and
 * the append-only triggers keep the money trail intact and the Supabase Data API (anon / authenticated / service_role) away from every row.
 */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
  await approvedUser(t); // rows in accounts, users, sessions, audit_log, ...
});
afterAll(async () => {
  await t.app.close();
});

/** A harmless-looking UPDATE per append-only table (an identity column cannot be assigned, so the trigger would never be reached). */
const TOUCH: Record<string, string> = { ledger_entries: 'amount = amount', audit_log: 'type = type' };
const tables = async () =>
  (
    await t.admin.all<{ relname: string }>(
      "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1",
    )
  ).map((r) => r.relname);

describe('the application role (cashew_app)', () => {
  it('is an ordinary login role: not superuser, no CREATEDB / CREATEROLE / REPLICATION / BYPASSRLS, owns nothing', async () => {
    const r = (await t.admin.one<Record<string, boolean>>(
      "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'cashew_app'",
    ))!;
    expect(r).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
      rolcanlogin: true,
    });
    expect(
      await t.admin.all("SELECT relname FROM pg_class WHERE relowner = (SELECT oid FROM pg_roles WHERE rolname = 'cashew_app')"),
    ).toEqual([]);
    expect((await t.db.one<{ u: string }>('SELECT current_user AS u'))!.u).toBe('cashew_app');
  });

  it('has exactly the privileges the code needs on every table (and none on a table that is not listed)', async () => {
    const all = await tables();
    expect(all.sort()).toEqual(Object.keys(APP_GRANTS).sort()); // a new table must be added to APP_GRANTS (and so get RLS and grants)
    for (const tbl of all) {
      const want = new Set(APP_GRANTS[tbl]!.split(',').map((x) => x.trim()));
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        const has = (await t.admin.one<{ h: boolean }>("SELECT has_table_privilege('cashew_app', ?, ?) AS h", tbl, priv))!.h;
        expect(has, `${tbl} ${priv}`).toBe(want.has(priv));
      }
    }
  });

  it('cannot change the schema: no CREATE on the schema, cannot drop, alter, truncate or disable a trigger', async () => {
    for (const sql of [
      'CREATE TABLE evil (x int)',
      'DROP TABLE accounts',
      'ALTER TABLE accounts DISABLE ROW LEVEL SECURITY',
      'ALTER TABLE ledger_entries DISABLE TRIGGER ledger_entries_append_only',
      'TRUNCATE accounts CASCADE',
      'CREATE POLICY p ON accounts FOR ALL USING (true)',
      'CREATE ROLE intruder',
      'SET session_replication_role = replica',
    ])
      await expect(t.db.script(sql), sql).rejects.toMatchObject({ code: expect.stringMatching(/^42501$|^42P01$/) });
  });
});

describe('append-only tables: the ledger and the audit trail', () => {
  it('refuses UPDATE, DELETE and TRUNCATE from the application role (no privilege)', async () => {
    for (const tbl of APPEND_ONLY_TABLES) {
      await expect(t.db.run(`UPDATE ${tbl} SET ${TOUCH[tbl]}`), `UPDATE ${tbl}`).rejects.toMatchObject({ code: '42501' });
      await expect(t.db.run(`DELETE FROM ${tbl}`), `DELETE ${tbl}`).rejects.toMatchObject({ code: '42501' });
      await expect(t.db.script(`TRUNCATE ${tbl}`), `TRUNCATE ${tbl}`).rejects.toMatchObject({ code: '42501' });
    }
    expect((await t.db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM ledger_entries'))!.n).toBeGreaterThanOrEqual(0);
  });

  it('refuses them from everybody else too (trigger): even the table owner / a superuser cannot rewrite history', async () => {
    await t.admin.run(
      "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, available_on, created_at) SELECT id, 'test', 'USD', 500, 'adjustment', 'x', 'x' FROM accounts LIMIT 1",
    );
    for (const tbl of APPEND_ONLY_TABLES) {
      await expect(t.admin.run(`UPDATE ${tbl} SET ${TOUCH[tbl]}`)).rejects.toThrow(/append-only/);
      await expect(t.admin.run(`DELETE FROM ${tbl}`)).rejects.toThrow(/append-only/);
      await expect(t.admin.script(`TRUNCATE ${tbl} CASCADE`)).rejects.toThrow(/append-only/);
    }
    // deleting an account would cascade into its ledger: refused as well (an account with history cannot disappear)
    await expect(t.admin.run('DELETE FROM accounts')).rejects.toThrow(/append-only|violates foreign key/);
  });

  it('can only be bypassed deliberately and visibly (a superuser switching triggers off, as the tests do)', async () => {
    const before = (await t.admin.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM audit_log'))!.n;
    await tamper(t, "UPDATE audit_log SET type = 'edited' WHERE id = (SELECT MIN(id) FROM audit_log)");
    expect((await t.app.ctx.audit.verifyChain()).ok).toBe(false); // …and the hash chain notices
    expect((await t.admin.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM audit_log'))!.n).toBe(before);
  });
});

describe('Row Level Security and the Supabase Data API roles', () => {
  it('RLS is enabled on EVERY table, and the only policy of each one is for cashew_app', async () => {
    const rls = await t.admin.all<{ relname: string; relrowsecurity: boolean }>(
      "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1",
    );
    expect(rls.length).toBe(Object.keys(APP_GRANTS).length);
    expect(rls.filter((r) => !r.relrowsecurity)).toEqual([]);
    const policies = await t.admin.all<{ tablename: string; roles: string }>(
      "SELECT tablename, roles::text AS roles FROM pg_policies WHERE schemaname = 'public'",
    );
    expect(policies.length).toBe(rls.length);
    expect(new Set(policies.map((p) => p.roles))).toEqual(new Set(['{cashew_app}']));
  });

  it('anon, authenticated and service_role (and PUBLIC) hold no privilege on any table, sequence or function', async () => {
    const acl = await t.admin.all<{ relname: string; grantee: string; privilege_type: string }>(
      `SELECT c.relname, CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS grantee, a.privilege_type
         FROM pg_class c, LATERAL aclexplode(c.relacl) a
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','S') AND (a.grantee = 0 OR a.grantee::regrole::text = ANY(?::text[]))`,
      `{${DATA_API_ROLES.join(',')}}`,
    );
    expect(acl).toEqual([]);
    const fn = await t.admin.all<{ proname: string; acl: string | null }>(
      "SELECT p.proname, p.proacl::text AS acl FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace",
    );
    expect(fn.length).toBeGreaterThan(0);
    for (const f of fn) expect(f.acl, f.proname).not.toMatch(/(^|[{,])=|anon|authenticated|service_role/); // EXECUTE not granted to PUBLIC or the API roles
  });

  it('reading or writing through the Data API roles fails on every table (permission denied)', async () => {
    for (const role of DATA_API_ROLES)
      for (const tbl of await tables()) {
        const probe = (sql: string) =>
          t.admin.tx(async () => {
            await t.admin.run(`SET LOCAL ROLE ${role}`);
            return t.admin.run(sql);
          });
        // "permission denied" (a grant is missing) or "does not exist" (anon / authenticated cannot even resolve names in schema public since migration 0011)
        const denied = { code: expect.stringMatching(/^(42501|42P01)$/) };
        await expect(probe(`SELECT * FROM ${tbl} LIMIT 1`), `${role} SELECT ${tbl}`).rejects.toMatchObject(denied);
        await expect(probe(`DELETE FROM ${tbl}`), `${role} DELETE ${tbl}`).rejects.toMatchObject(denied);
      }
  });

  it('even a role that is granted SELECT by mistake sees NO rows: RLS without a policy is deny-all', async () => {
    await t.admin.script(`
      DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF; END $$;
      GRANT USAGE ON SCHEMA public TO rls_probe;
      GRANT SELECT, INSERT ON accounts TO rls_probe;`);
    try {
      const total = (await t.admin.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM accounts'))!.n;
      expect(total).toBeGreaterThan(0);
      const seen = await t.admin.tx(async () => {
        await t.admin.run('SET LOCAL ROLE rls_probe');
        return (await t.admin.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM accounts'))!.n;
      });
      expect(seen).toBe(0);
      await expect(
        t.admin.tx(async () => {
          await t.admin.run('SET LOCAL ROLE rls_probe');
          await t.admin.run("INSERT INTO accounts (id, created_at) VALUES ('smuggled', 'x')");
        }),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await t.admin.script('REVOKE ALL ON accounts FROM rls_probe; REVOKE USAGE ON SCHEMA public FROM rls_probe; DROP ROLE rls_probe');
    }
  });

  it('new tables created later get the same lockdown automatically (default privileges revoked for the Data API roles)', async () => {
    await t.admin.script('CREATE TABLE zz_future_table (x int)');
    try {
      const acl = await t.admin.all(
        "SELECT 1 FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.relname = 'zz_future_table' AND a.grantee::regrole::text = ANY('{anon,authenticated,service_role}')",
      );
      expect(acl).toEqual([]);
    } finally {
      await t.admin.script('DROP TABLE zz_future_table');
    }
  });
});
