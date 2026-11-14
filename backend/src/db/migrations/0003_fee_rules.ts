/**
 * Configurable fees (ADR-0015): one table of RULES (a percentage plus a fixed amount per merchant / method / currency / installments) and the
 * snapshot columns that freeze, on every payment, the rate it was charged.
 *
 * The platform's default rules are SEEDED here with the rates that were hard-coded before (USD 2.9 % + 30¢, EUR 1.5 % + 25¢), so the money
 * behaves exactly as it did the moment this migration runs. Same conventions as the earlier migrations: TEXT ISO-8601 timestamps, idempotent
 * statements, Row Level Security with a policy for the application role only, no privilege for the Data API roles.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). Rules are edited and deleted by staff. */
export const FEE_GRANTS: Record<string, string> = {
  fee_rules: 'SELECT, INSERT, UPDATE, DELETE',
};

const tables = Object.keys(FEE_GRANTS);
const NOW_ISO = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export const m0003 = /* sql */ `
-- ── fee rules ─────────────────────────────────────────────────────────────
-- account_id NULL = a platform default. method '*' = every method, currency '*' = every currency, installments 0 = any number of them.
-- percent_bps: basis points (5 % = 500). fixed_amount: minor units. One rule per (scope, method, currency, installments): the unique index makes a
-- concurrent double insert impossible, and "set a rule" is an upsert on it. The method is not an enum here: adding a payment method needs no migration.
CREATE TABLE IF NOT EXISTS fee_rules (
  id           TEXT PRIMARY KEY,
  account_id   TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  method       TEXT NOT NULL CHECK (method = '*' OR method ~ '^[a-z][a-z0-9_]{1,29}$'),
  currency     TEXT NOT NULL CHECK (currency IN ('*','USD','EUR')),
  installments INTEGER NOT NULL DEFAULT 0 CHECK (installments BETWEEN 0 AND 24),
  percent_bps  INTEGER NOT NULL CHECK (percent_bps BETWEEN 0 AND 5000),
  fixed_amount BIGINT NOT NULL CHECK (fixed_amount BETWEEN 0 AND 100000),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  updated_by   TEXT                        -- the staff id, or 'system' for the seeded defaults
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fee_rules_key ON fee_rules (COALESCE(account_id, ''), method, currency, installments);
CREATE INDEX IF NOT EXISTS idx_fee_rules_account ON fee_rules(account_id);

-- The platform defaults = the rates that used to be constants in the code. DO NOTHING: running this again never overwrites an edited default.
INSERT INTO fee_rules (id, account_id, method, currency, installments, percent_bps, fixed_amount, created_at, updated_at, updated_by)
VALUES
  ('fee_default_usd', NULL, '*', 'USD', 0, 290, 30, ${NOW_ISO}, ${NOW_ISO}, 'system'),
  ('fee_default_eur', NULL, '*', 'EUR', 0, 150, 25, ${NOW_ISO}, ${NOW_ISO}, 'system')
ON CONFLICT DO NOTHING;

-- ── the rate a payment was charged, frozen at payment time ─────────────────
-- NULL percent / fixed = a payment from before this migration (its fee column is the truth). A rule that changes later never rewrites history.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS installments    INTEGER NOT NULL DEFAULT 1;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee_percent_bps INTEGER;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee_fixed       BIGINT;

-- ── Row Level Security + privileges (same model as every other table) ─────
${tables.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n')}
${tables
  .map(
    (t) => `DROP POLICY IF EXISTS cashew_app_access ON ${t};
CREATE POLICY cashew_app_access ON ${t} FOR ALL TO cashew_app USING (true) WITH CHECK (true);`,
  )
  .join('\n')}
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      ${tables.map((t) => `EXECUTE format('REVOKE ALL ON ${t} FROM %I', r);`).join('\n      ')}
    END IF;
  END LOOP;
END
$do$;
${tables.map((t) => `REVOKE ALL ON ${t} FROM PUBLIC;`).join('\n')}
${tables.map((t) => `GRANT ${FEE_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
