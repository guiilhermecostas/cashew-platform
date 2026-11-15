/**
 * Cryptography, audit chain and privacy (ADR-0023).
 *
 *  - audit_log: `chain_v` / `kid` (the chain becomes an HMAC under a key the database never sees; old rows stay version 1), a trigger that refuses any row
 *    that does not continue the chain (the database itself rejects a forged or out-of-order row, whatever the role), and `audit_checkpoints` (where the
 *    verifier job resumes, and its lease so only one instance runs it).
 *  - kyc_documents: `dek_enc` (the wrapped data key of envelope encryption), `name_enc` (the file name, encrypted: it is often a person's name); the
 *    unkeyed `sha256` of the plaintext document is no longer written and may be empty.
 *  - `bank_accounts.address_hash` and the other keyed hashes now derive from sub-keys of the key ring: `crypto:reencrypt` recomputes the old ones.
 *
 * Idempotent like every migration here. No data is lost: columns are added, constraints relaxed.
 */
export const CRYPTO_GRANTS: Record<string, string> = {
  audit_checkpoints: 'SELECT, INSERT, UPDATE',
};
const tables = Object.keys(CRYPTO_GRANTS);

export const m0013 = /* sql */ `
-- ── audit trail: keyed chain ──────────────────────────────────────────────
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS chain_v SMALLINT NOT NULL DEFAULT 1;   -- 1 = unkeyed sha256 (legacy), 2 = HMAC under the chain sub-key
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS kid     TEXT;                          -- the master key id the HMAC sub-key was derived from

-- The database refuses a row that does not continue the chain: prev_hash must be the hash of the last row (or 'genesis'), and the chain version
-- can never go back to the unkeyed one once keyed rows exist. It takes the same advisory lock as the application, so a row written by any other
-- path is serialised with it. (A row that does continue the chain but carries a hash nobody can compute without the key fails verification.)
CREATE OR REPLACE FUNCTION cashew_audit_chain_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE last_hash text; last_v smallint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('cashew.audit_log.chain', 0));
  SELECT hash, chain_v INTO last_hash, last_v FROM audit_log ORDER BY id DESC LIMIT 1;
  IF NOT FOUND THEN last_hash := 'genesis'; last_v := 0; END IF;
  IF NEW.prev_hash IS DISTINCT FROM last_hash THEN
    RAISE EXCEPTION 'audit_log: prev_hash does not continue the chain' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.chain_v < last_v THEN
    RAISE EXCEPTION 'audit_log: the chain version cannot go back to an unkeyed hash' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_audit_chain_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER audit_log_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION cashew_audit_chain_guard();

-- Where the verifier resumes, and a lease (an instant) so that only one server instance runs it at a time. One row.
CREATE TABLE IF NOT EXISTS audit_checkpoints (
  id               SMALLINT PRIMARY KEY CHECK (id = 1),
  last_id          BIGINT   NOT NULL,
  last_hash        TEXT     NOT NULL,
  last_version     SMALLINT NOT NULL DEFAULT 1,
  verified_at      TEXT     NOT NULL,
  full_verified_at TEXT,
  lease_until      TEXT
);

-- ── identity documents: envelope encryption, no plaintext digest, encrypted name ─
ALTER TABLE kyc_documents ADD COLUMN IF NOT EXISTS dek_enc  TEXT;   -- the file's own data key, wrapped under the kek/kyc-doc sub-key (NULL = written before)
ALTER TABLE kyc_documents ADD COLUMN IF NOT EXISTS name_enc TEXT;   -- the original file name, encrypted (original_name then holds a generic label)
ALTER TABLE kyc_documents ALTER COLUMN sha256 DROP NOT NULL;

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
REVOKE ALL ON ${tables.join(', ')} FROM PUBLIC;
${tables.map((t) => `GRANT ${CRYPTO_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
