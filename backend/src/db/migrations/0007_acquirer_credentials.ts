/**
 * Acquirer credentials (ADR-0019): the keys of the payment provider (Stripe first) are configured in the staff console and kept HERE, encrypted,
 * instead of in the server's environment.
 *
 * One row per (provider, mode). The secret fields (secret key, webhook signing secret) are one AES-256-GCM blob in `secrets_enc`, bound to its own
 * row by the AAD `acquirer:<provider>:<mode>`: copying the ciphertext to another row fails closed. Only masked hints (the last 4 characters) and
 * the non-secret fields (the publishable key, which is public by design) are readable without the encryption key. `version` grows on every write:
 * each server instance compares it on a short timer and reloads its gateways, so a change reaches all of them within seconds.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps, idempotent statements, Row Level Security with a policy for the application
 * role only, and no privilege at all for the Data API roles (anon / authenticated / service_role).
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). Staff add, replace and remove credentials. */
export const ACQUIRER_GRANTS: Record<string, string> = {
  acquirer_credentials: 'SELECT, INSERT, UPDATE, DELETE',
};

const tables = Object.keys(ACQUIRER_GRANTS);

export const m0007 = /* sql */ `
-- ── acquirer credentials ──────────────────────────────────────────────────
-- secrets_enc    AES-256-GCM JSON of the secret fields, AAD "acquirer:<provider>:<mode>" (never readable without ENCRYPTION_KEY).
-- public_fields  JSON of the non-secret fields (e.g. the publishable key).
-- secret_hints   JSON of masked hints (prefix and last 4 characters only): what the console shows instead of the secret.
-- provider_account  the account id the provider reported when the key was verified (e.g. acct_...); verified_at: when.
-- version        1, 2, 3...: incremented on every change so that every server instance notices it.
CREATE TABLE IF NOT EXISTS acquirer_credentials (
  provider         TEXT    NOT NULL CHECK (provider IN ('stripe')),
  mode             TEXT    NOT NULL CHECK (mode IN ('test','live')),
  secrets_enc      TEXT    NOT NULL,
  public_fields    TEXT    NOT NULL DEFAULT '{}',
  secret_hints     TEXT    NOT NULL DEFAULT '{}',
  provider_account TEXT,
  verified_at      TEXT,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL,
  updated_by       TEXT    NOT NULL,                      -- the staff id
  version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY (provider, mode)
);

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
${tables.map((t) => `GRANT ${ACQUIRER_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
