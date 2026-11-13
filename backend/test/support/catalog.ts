import type { Db } from '../../src/db/client.js';

/**
 * A deterministic dump of everything the schema defines (tables, columns, types, defaults, constraints, indexes, triggers, functions,
 * Row Level Security flags and policies, privileges, default privileges, recorded migrations), read from the system catalogs.
 * Two databases with the same dump have the same schema.
 */
export async function catalog(admin: Db) {
  const q = <T = Record<string, unknown>>(sql: string) => admin.all<T>(sql);
  return {
    columns: await q(
      `SELECT table_name, column_name, ordinal_position, data_type, udt_name, is_nullable, column_default, is_identity, identity_generation
         FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
    ),
    constraints: await q(
      `SELECT c.conrelid::regclass::text AS tbl, c.conname, c.contype, pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' ORDER BY 1, 2`,
    ),
    indexes: await q(`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`),
    triggers: await q(
      `SELECT tgrelid::regclass::text AS tbl, tgname, pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`,
    ),
    functions: await q(
      `SELECT p.proname, pg_get_functiondef(p.oid) AS def, p.proacl::text AS acl
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1`,
    ),
    rls: await q(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`,
    ),
    policies: await q(
      `SELECT tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2`,
    ),
    grants: await q(
      `SELECT c.relname, CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS grantee, a.privilege_type
         FROM pg_class c, LATERAL aclexplode(c.relacl) a
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S') ORDER BY 1, 2, 3`,
    ),
    defaultAcl: await q(
      `SELECT d.defaclrole::regrole::text AS role, d.defaclobjtype AS kind, d.defaclacl::text AS acl
         FROM pg_default_acl d WHERE d.defaclnamespace = 'public'::regnamespace ORDER BY 1, 2`,
    ),
    migrations: (await q<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id')).map((r) => r.id),
  };
}
