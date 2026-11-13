/**
 * The staff console (ADR-0014): staff accounts, their own sessions and sign-in challenges, the review columns, and the indexes the cross-merchant
 * listings need.
 *
 * Staff are NOT merchants. They have their own tables (a merchant row can never become staff by a bug or a crafted request), their own session
 * store and their own authenticator secret, which is mandatory. Same conventions as the baseline: TEXT ISO-8601 timestamps, idempotent statements,
 * Row Level Security on every table with a policy for the application role only, and no privilege for the Data API roles.
 */

/** Privileges of the application role on the tables added here (merged with the baseline's in ./grants.ts). */
export const ADMIN_GRANTS: Record<string, string> = {
  staff_users: 'SELECT, INSERT, UPDATE', // staff are disabled, never deleted: the audit trail keeps pointing at them
  staff_sessions: 'SELECT, INSERT, UPDATE, DELETE',
  staff_login_challenges: 'SELECT, INSERT, UPDATE, DELETE',
};

const tables = Object.keys(ADMIN_GRANTS);

export const m0002 = /* sql */ `
-- ── staff ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS staff_users (
  id                   TEXT PRIMARY KEY,
  email                TEXT NOT NULL,     -- unique case-insensitively: see uq_staff_email_lower
  name                 TEXT NOT NULL,
  role                 TEXT NOT NULL CHECK (role IN ('support','reviewer','admin')),
  password_hash        TEXT NOT NULL,     -- argon2id over HMAC(pepper, password), like the merchants'
  password_changed_at  TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0,1)),  -- a temporary password must be replaced at once
  mfa_secret_enc       TEXT NOT NULL,     -- authenticator (TOTP) secret, AES-256-GCM, AAD "staff:<id>:mfa". Mandatory: there is no staff without it
  mfa_last_step        INTEGER,           -- TOTP replay protection
  disabled_at          TEXT,              -- set = cannot sign in, sessions revoked
  last_login_at        TEXT,
  created_at           TEXT NOT NULL,
  created_by           TEXT               -- the staff id, or 'cli'
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_email_lower ON staff_users (lower(email));

-- Only the SHA-256 of the cookie value is stored. step_up_at: the last time an authenticator code was entered in this session (decisions need it fresh).
CREATE TABLE IF NOT EXISTS staff_sessions (
  id           TEXT PRIMARY KEY,
  staff_id     TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  csrf_secret  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  step_up_at   TEXT,
  ip           TEXT,
  user_agent   TEXT,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_staff ON staff_sessions(staff_id);

-- A correct password only yields one of these; the authenticator code turns it into a session. Five attempts, five minutes.
CREATE TABLE IF NOT EXISTS staff_login_challenges (
  id         TEXT PRIMARY KEY,           -- sha256 of the opaque challenge id
  staff_id   TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  ip         TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staff_challenges_staff ON staff_login_challenges(staff_id);

-- ── review bookkeeping and listing indexes ────────────────────────────────
-- Who decided the identity review (a staff id, or NULL for the older / automatic paths).
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS kyc_reviewed_by TEXT;
CREATE INDEX IF NOT EXISTS idx_accounts_created ON accounts(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_accounts_kyc_status ON accounts(kyc_status, kyc_submitted_at, id);
CREATE INDEX IF NOT EXISTS idx_payments_mode_created ON payments(mode, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_bank_status_created ON bank_accounts(status, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_audit_type ON audit_log(type, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_account ON audit_log(account_id, id DESC);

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
${tables.map((t) => `GRANT ${ADMIN_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
