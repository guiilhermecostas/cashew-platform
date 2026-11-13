import { MIGRATIONS_TABLE_SQL } from './migrate.js';
import { migrations } from './migrations/index.js';

const HEADER = `-- ============================================================================
-- Cash.ew database schema (PostgreSQL 15+ / Supabase)
--
-- GENERATED FILE - DO NOT EDIT BY HAND.
-- Source of truth: backend/src/db/migrations/ (append-only). Regenerate with:
--     npm run db:schema
-- A backend test (backend/test/schema-sql.test.ts) fails when this file and the migrations disagree
-- (it applies the file and the migrations to two empty databases and compares the catalogs).
--
-- Order of operations for a NEW database (full instructions: database/README.md):
--   1. database/app-role.sql   creates the role the server connects as (cashew_app). Edit its password first.
--   2. this file               creates the tables, indexes, triggers, Row Level Security and privileges. Run it as the admin role
--                              (postgres in the Supabase SQL Editor). It stops at once if cashew_app does not exist yet.
--   3. Supabase dashboard: turn the Data API off (Project Settings > Data API) - see database/README.md.
--
-- Re-running: every statement is idempotent (IF NOT EXISTS / OR REPLACE / ON CONFLICT), so pasting this file again is harmless; it never
-- alters or drops an existing table. Schema CHANGES come as new migrations (npm run migrate, or \`npm run migrate -- --print\` and paste).
--
-- Notes: timestamps are TEXT holding ISO-8601 UTC strings (ADR-0013); money is BIGINT in minor units; e-mail uniqueness is a unique
-- index on lower(email); schema_migrations lists the migrations this file already contains, so the server does not ask for them again.
-- ============================================================================
`;

/** The complete current schema, built from the very migrations the migrator applies (so the two cannot differ in content). */
export function generateSchemaSql(): string {
  const parts = migrations.map(
    (m) => `-- ── ${m.id} ${'─'.repeat(Math.max(3, 70 - m.id.length))}
${m.sql.trim()}

INSERT INTO schema_migrations (id, applied_at) VALUES ('${m.id}', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;`,
  );
  return `${HEADER}\nBEGIN;\n\n${MIGRATIONS_TABLE_SQL};\n\n${parts.join('\n\n')}\n\nCOMMIT;\n`;
}
