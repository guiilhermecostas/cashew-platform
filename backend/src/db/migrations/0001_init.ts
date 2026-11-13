/**
 * Baseline of the PostgreSQL schema (PostgreSQL 15+, Supabase compatible).
 *
 * The earlier history (migrations 0001-0007) is collapsed into this single baseline: nothing ever ran on PostgreSQL before, so there is
 * nothing to keep compatible. From here on the convention is the usual one: append-only, never edit a migration that has shipped.
 *
 * Conventions (ADR-0013):
 *  - Timestamps stay TEXT holding ISO-8601 UTC strings ('2025-01-31T09:00:00.000Z'): lexicographic order is chronological order, which keeps
 *    the application code and its tests unchanged. Moving to timestamptz is a documented follow-up.
 *  - Money is BIGINT in minor units. 0/1 flags stay INTEGER with CHECKs.
 *  - E-mail addresses are unique case-insensitively through a unique index on lower(email) (no extension needed); every lookup uses lower().
 *  - Every statement is idempotent (IF NOT EXISTS / OR REPLACE / ON CONFLICT) so database/schema.sql can be pasted again safely.
 *  - Row Level Security is enabled on EVERY table. Only the application role has a policy; anon / authenticated / service_role (Supabase's
 *    Data API roles) have none and no privileges either: the Data API can read and write nothing.
 *  - The application role (cashew_app) gets only the privileges the code needs; append-only tables get no UPDATE / DELETE, and a trigger
 *    refuses them for everybody (including the table owner).
 */

/** Privileges of the application role per table. Anything not listed is not granted. Keep in step with the code (a test checks append-only tables). */
export const APP_GRANTS: Record<string, string> = {
  schema_migrations: 'SELECT',
  accounts: 'SELECT, INSERT, UPDATE',
  users: 'SELECT, INSERT, UPDATE',
  sessions: 'SELECT, INSERT, UPDATE, DELETE',
  login_challenges: 'SELECT, INSERT, UPDATE, DELETE',
  login_attempts: 'SELECT, INSERT, UPDATE, DELETE',
  email_tokens: 'SELECT, INSERT, UPDATE, DELETE',
  mfa_backup_codes: 'SELECT, INSERT, UPDATE, DELETE',
  audit_log: 'SELECT, INSERT', // append-only
  kyc_documents: 'SELECT, INSERT, DELETE',
  bank_accounts: 'SELECT, INSERT, UPDATE',
  ledger_entries: 'SELECT, INSERT', // append-only
  payouts: 'SELECT, INSERT, UPDATE',
  api_keys: 'SELECT, INSERT, UPDATE',
  webhooks: 'SELECT, INSERT, UPDATE, DELETE',
  dev_outbox: 'SELECT, INSERT, DELETE',
  idempotency_keys: 'SELECT, INSERT, UPDATE, DELETE',
  provider_events: 'SELECT, INSERT, DELETE',
  pending_registrations: 'SELECT, INSERT, UPDATE, DELETE',
  checkout_sessions: 'SELECT, INSERT, UPDATE, DELETE',
  payments: 'SELECT, INSERT, UPDATE',
  webhook_events: 'SELECT, INSERT, DELETE',
  webhook_deliveries: 'SELECT, INSERT, UPDATE, DELETE',
  payout_account_requests: 'SELECT, INSERT, UPDATE, DELETE',
};
export const APPEND_ONLY_TABLES = ['ledger_entries', 'audit_log'] as const;
/** Roles that Supabase creates for its Data API (PostgREST). They must never reach this schema. Roles that do not exist are skipped. */
export const DATA_API_ROLES = ['anon', 'authenticated', 'service_role'] as const;

const security = (): string => {
  const tables = Object.keys(APP_GRANTS);
  const rls = tables.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n');
  const policies = tables
    .map(
      (t) => `DROP POLICY IF EXISTS cashew_app_access ON ${t};
CREATE POLICY cashew_app_access ON ${t} FOR ALL TO cashew_app USING (true) WITH CHECK (true);`,
    )
    .join('\n');
  const grants = tables.map((t) => `GRANT ${APP_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n');
  return `
-- ── append-only tables ────────────────────────────────────────────────────
-- The ledger and the audit trail are never edited: the application role has no UPDATE / DELETE on them, and this trigger refuses both
-- (and TRUNCATE) for every role, the table owner included. Corrections are new rows (adjustments, reversing entries).
CREATE OR REPLACE FUNCTION cashew_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$fn$;
REVOKE ALL ON FUNCTION cashew_forbid_mutation() FROM PUBLIC;
${APPEND_ONLY_TABLES.map(
  (t) => `CREATE OR REPLACE TRIGGER ${t}_append_only BEFORE UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION cashew_forbid_mutation();
CREATE OR REPLACE TRIGGER ${t}_no_truncate BEFORE TRUNCATE ON ${t} FOR EACH STATEMENT EXECUTE FUNCTION cashew_forbid_mutation();`,
).join('\n')}

-- ── Row Level Security: deny-all for everybody except the application role ─
${rls}
${policies}

-- ── privileges ────────────────────────────────────────────────────────────
-- Supabase grants new tables to anon / authenticated / service_role by default and exposes them through its Data API. Take all of it back,
-- for today's objects and for the ones created later. (Identity columns need no sequence privilege: INSERT is enough.)
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY[${DATA_API_ROLES.map((x) => `'${x}'`).join(', ')}] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO cashew_app;
${grants}
`;
};

export const m0001 = /* sql */ `
-- The role the application connects as must exist (database/app-role.sql creates it).
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cashew_app') THEN
    RAISE EXCEPTION 'Role cashew_app does not exist: run database/app-role.sql first (see database/README.md)';
  END IF;
END
$do$;

-- ── identity ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS accounts (
  id                    TEXT PRIMARY KEY,
  kyc_status            TEXT NOT NULL DEFAULT 'not_started'
                        CHECK (kyc_status IN ('not_started','in_progress','pending_review','approved','rejected')),
  kyc_business_type     TEXT CHECK (kyc_business_type IN ('individual','company')),
  kyc_country           TEXT,
  kyc_details_enc       TEXT,            -- AES-256-GCM encrypted JSON (step 2)
  kyc_submitted_at      TEXT,
  kyc_reviewed_at       TEXT,
  kyc_rejection_reason  TEXT,
  created_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  account_id          TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email               TEXT NOT NULL,     -- unique case-insensitively: see uq_users_email_lower
  first_name          TEXT NOT NULL,
  last_name           TEXT NOT NULL,
  phone               TEXT NOT NULL,
  password_hash       TEXT NOT NULL,
  password_changed_at TEXT NOT NULL,
  email_verified_at   TEXT,
  mfa_secret_enc      TEXT,              -- encrypted TOTP secret (set only after enrolment is confirmed)
  mfa_pending_enc     TEXT,              -- secret awaiting first valid code
  mfa_enabled_at      TEXT,
  mfa_last_step       INTEGER,           -- TOTP replay protection
  last_login_at       TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  terms_accepted_at   TEXT,              -- which version of the legal documents was accepted, and when (NULL before versioning)
  terms_version       TEXT,
  privacy_version     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON users (lower(email));
CREATE INDEX IF NOT EXISTS idx_users_account ON users(account_id);

-- Only the SHA-256 of the cookie value is stored: a database leak does not yield usable sessions.
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,         -- sha256(token)
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_secret  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,            -- absolute lifetime
  reauth_at    TEXT,                     -- last password re-confirmation (step-up)
  ip           TEXT,
  user_agent   TEXT,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_challenges (  -- second factor pending after a correct password
  id         TEXT PRIMARY KEY,           -- sha256(challenge token)
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  ip         TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_challenges_user ON login_challenges(user_id);

-- Keyed by sha256(email) and independent of whether the account exists → lockout cannot be used to enumerate users.
CREATE TABLE IF NOT EXISTS login_attempts (
  key          TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL,
  lock_level   INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

CREATE TABLE IF NOT EXISTS email_tokens (
  id         TEXT PRIMARY KEY,           -- sha256(token)
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);

CREATE TABLE IF NOT EXISTS mfa_backup_codes (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_backup_user ON mfa_backup_codes(user_id);

-- Tamper-evident: each row's hash covers the previous row's hash (a hash chain). Append-only (trigger below). Rows are chained one at a
-- time under a transaction-scoped advisory lock (lib/audit.ts), so ids grow in chain order; gaps (rolled-back inserts) are harmless.
CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ts         TEXT NOT NULL,
  account_id TEXT,
  user_id    TEXT,
  type       TEXT NOT NULL,
  ip         TEXT,
  user_agent TEXT,
  meta       TEXT,
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, id DESC);

-- ── KYC ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS kyc_documents (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('identity_document','proof_of_address','company_registration')),
  original_name TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  storage_key   TEXT NOT NULL,           -- random file name; content is AES-256-GCM encrypted on disk
  sha256        TEXT NOT NULL,
  uploaded_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_docs_account ON kyc_documents(account_id);

-- Payout (bank) accounts. status: in_review -> approved | rejected (removal is a soft delete: deleted_at). A LIVE payout may only go to an
-- approved account. reviewed_by: 'kyc' = covered by the identity review, 'dev' = the dev-only route, otherwise the staff reviewer's id.
CREATE TABLE IF NOT EXISTS bank_accounts (
  id               TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  currency         TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  account_holder   TEXT NOT NULL,
  details_enc      TEXT NOT NULL,        -- encrypted JSON: IBAN, or routing + account number
  label            TEXT NOT NULL,        -- masked, safe to display
  created_at       TEXT NOT NULL,
  deleted_at       TEXT,
  status           TEXT NOT NULL DEFAULT 'in_review' CHECK (status IN ('in_review','approved','rejected')),
  reviewed_at      TEXT,
  reviewed_by      TEXT,
  rejection_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_bank_account ON bank_accounts(account_id);
-- One payout account per account and currency, enforced by the database (a race cannot create two). Rejected and removed ones do not count.
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_one_per_currency ON bank_accounts(account_id, currency)
  WHERE deleted_at IS NULL AND status IN ('in_review','approved');

-- A pending "add a payout account" request waits here until the e-mail code AND the authenticator (TOTP) code are entered. The bank details
-- wait ENCRYPTED (AES-256-GCM, AAD "payout-request:<id>"); the id is the SHA-256 of the opaque request id the client holds.
CREATE TABLE IF NOT EXISTS payout_account_requests (
  id             TEXT PRIMARY KEY,                                  -- sha256 of the opaque request id
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency       TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  account_holder TEXT NOT NULL,
  details_enc    TEXT NOT NULL,                                     -- encrypted JSON: IBAN, or routing + account number
  label          TEXT NOT NULL,                                     -- masked, safe to display / e-mail
  code_hash      TEXT NOT NULL,                                     -- HMAC(pepper, id:code): the e-mail code is never stored
  attempts       INTEGER NOT NULL DEFAULT 0,
  sends          INTEGER NOT NULL DEFAULT 1,
  last_sent_at   TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
-- a new request for the same currency replaces the previous one
CREATE UNIQUE INDEX IF NOT EXISTS idx_payout_request_user_currency ON payout_account_requests(user_id, currency);
CREATE INDEX IF NOT EXISTS idx_payout_requests_account ON payout_account_requests(account_id);

-- Sign-up is two-step: the account does NOT exist until the e-mail address has been proven with a 6-digit code.
-- A pending registration holds the submitted details (password ALREADY hashed — the plain text is never stored) for a few minutes.
CREATE TABLE IF NOT EXISTS pending_registrations (
  id               TEXT PRIMARY KEY,          -- sha256(registrationId); the id itself is only ever held by the browser tab
  email            TEXT NOT NULL,             -- compared case-insensitively: see idx_pending_reg_email
  first_name       TEXT NOT NULL,
  last_name        TEXT NOT NULL,
  phone            TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  code_hash        TEXT NOT NULL,             -- HMAC(pepper, id:code); the code itself is only in the e-mail
  attempts         INTEGER NOT NULL DEFAULT 0, -- wrong codes so far; the registration is destroyed after 5
  sends            INTEGER NOT NULL DEFAULT 1, -- codes e-mailed so far (resend cap)
  last_sent_at     TEXT NOT NULL,
  decoy            INTEGER NOT NULL DEFAULT 0 CHECK (decoy IN (0,1)), -- e-mail already registered / throttled: same responses, no code exists
  terms_version    TEXT NOT NULL,
  privacy_version  TEXT NOT NULL,
  ip               TEXT,
  expires_at       TEXT NOT NULL,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pending_reg_email   ON pending_registrations (lower(email));
CREATE INDEX IF NOT EXISTS idx_pending_reg_expires ON pending_registrations(expires_at);

-- ── money ─────────────────────────────────────────────────────────────────
-- All amounts are BIGINT integers in minor units. Test and live data never mix (mode column on every table).

-- A hosted-checkout link nobody has paid yet is NOT a payment: it lives here. The payment created for a session reuses the SAME id.
CREATE TABLE IF NOT EXISTS checkout_sessions (
  id             TEXT PRIMARY KEY,                         -- pay_...; the payment created for this session has the same id
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode           TEXT NOT NULL CHECK (mode IN ('test','live')),
  amount         BIGINT NOT NULL CHECK (amount > 0),       -- fixed at creation: the client can never change it afterwards
  currency       TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  description    TEXT,
  customer_email TEXT,
  metadata       TEXT NOT NULL DEFAULT '{}',               -- merchant metadata, JSON object of strings
  return_url     TEXT,
  provider       TEXT NOT NULL CHECK (provider IN ('stripe','sandbox')),
  provider_ref   TEXT,                                     -- Stripe PaymentIntent id (pi_...) or sandbox reference; NULL only while being created
  card_brand     TEXT CHECK (card_brand IN ('visa','mastercard')),  -- display only; seen before the payment exists, copied to it on creation
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','expired')),
                                                           -- open: waiting for the customer · completed: a payment row exists · expired: never paid
  expires_at     TEXT NOT NULL,                            -- an open session can no longer be paid after this instant
  created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_checkout_sessions_provider_ref ON checkout_sessions(provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_acct   ON checkout_sessions(account_id, mode, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_expiry ON checkout_sessions(expires_at) WHERE status = 'open';

-- A payment exists only once the card was charged and has an outcome (succeeded | failed | refunded).
CREATE TABLE IF NOT EXISTS payments (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode           TEXT NOT NULL CHECK (mode IN ('test','live')),
  amount         BIGINT NOT NULL CHECK (amount > 0),
  currency       TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  fee            BIGINT NOT NULL DEFAULT 0,
  net            BIGINT NOT NULL DEFAULT 0,
  status         TEXT NOT NULL CHECK (status IN ('succeeded','failed','refunded')),
  method         TEXT NOT NULL,
  card_brand     TEXT CHECK (card_brand IN ('visa','mastercard')),
  description    TEXT,
  customer_email TEXT,
  failure_code   TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_acct ON payments(account_id, mode, created_at DESC);

-- Append-only ledger. A balance is always SUM(amount); never a mutable column.
CREATE TABLE IF NOT EXISTS ledger_entries (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode         TEXT NOT NULL CHECK (mode IN ('test','live')),
  currency     TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  amount       BIGINT NOT NULL,          -- signed: credits > 0, debits < 0
  type         TEXT NOT NULL CHECK (type IN ('payment','fee','refund','payout','adjustment')),
  ref_id       TEXT,
  available_on TEXT NOT NULL,            -- funds count as "pending" until this instant
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_acct ON ledger_entries(account_id, mode, currency);

CREATE TABLE IF NOT EXISTS payouts (
  id                TEXT PRIMARY KEY,
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode              TEXT NOT NULL CHECK (mode IN ('test','live')),
  currency          TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  amount            BIGINT NOT NULL CHECK (amount > 0),
  status            TEXT NOT NULL CHECK (status IN ('pending','in_transit','paid','failed')),
  bank_account_id   TEXT REFERENCES bank_accounts(id),
  destination_label TEXT NOT NULL,
  arrival_date      TEXT NOT NULL,
  failure_reason    TEXT,
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payouts_acct ON payouts(account_id, mode, created_at DESC);

-- Idempotency-Key support for the public API. status_code = 0 while the first request is still being processed.
-- response_json never contains client secrets (a replay rebuilds the session from the payments table).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  key           TEXT NOT NULL,
  request_hash  TEXT NOT NULL,           -- sha256(mode | method | path | canonical body)
  status_code   INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (account_id, key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);

-- Gateway webhook events already processed (dedupe by event id). Written in the same transaction as the state change.
CREATE TABLE IF NOT EXISTS provider_events (
  id          TEXT PRIMARY KEY,
  provider    TEXT NOT NULL,
  type        TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- ── developers ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS api_keys (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  mode         TEXT NOT NULL CHECK (mode IN ('test','live')),
  prefix       TEXT NOT NULL,
  last4        TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,     -- sha256 of the full secret; the secret itself is shown once
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_keys_account ON api_keys(account_id);

-- Endpoints are per mode (test / live), like API keys.
CREATE TABLE IF NOT EXISTS webhooks (
  id                   TEXT PRIMARY KEY,
  account_id           TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  url                  TEXT NOT NULL,
  events               TEXT NOT NULL,    -- JSON array
  secret_enc           TEXT NOT NULL,    -- signing secret, encrypted
  enabled              INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL,
  mode                 TEXT NOT NULL DEFAULT 'test' CHECK (mode IN ('test','live')),
  secret_enc_previous  TEXT,             -- the previous signing secret while a rotation is in its grace period
  previous_expires_at  TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  disabled_reason      TEXT CHECK (disabled_reason IS NULL OR disabled_reason IN ('consecutive_failures'))
);
CREATE INDEX IF NOT EXISTS idx_webhooks_account ON webhooks(account_id);

-- Outbound webhook delivery (outbox pattern).
-- webhook_events      one row per thing that happened. Written in the SAME transaction as the state change that caused it, so nothing is lost
--                     and nothing is announced for work that was rolled back. 'payload' is the exact JSON envelope that is POSTed.
-- webhook_deliveries  one row per (event, endpoint): its state machine (scheduled -> delivered | failed), the attempt counter and the result of
--                     the last attempt. A background dispatcher claims due rows atomically.
CREATE TABLE IF NOT EXISTS webhook_events (
  id         TEXT PRIMARY KEY,                                      -- evt_...
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode       TEXT NOT NULL CHECK (mode IN ('test','live')),
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,                                         -- JSON envelope, as sent
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_created ON webhook_events(created_at);
CREATE INDEX IF NOT EXISTS idx_webhook_events_acct    ON webhook_events(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id              TEXT PRIMARY KEY,                                 -- dlv_...
  event_id        TEXT NOT NULL REFERENCES webhook_events(id) ON DELETE CASCADE,
  webhook_id      TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  attempt         INTEGER NOT NULL DEFAULT 0,                       -- attempts made (or claimed) so far
  max_attempts    INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','delivered','failed')),
  next_attempt_at TEXT,                                             -- due time while scheduled; while an attempt is in flight it is the lease expiry
  response_status INTEGER,                                          -- HTTP status of the last attempt, if the server answered
  duration_ms     INTEGER,
  error           TEXT,                                             -- short fixed code, never raw text from the receiver
  created_at      TEXT NOT NULL,
  last_attempt_at TEXT,
  delivered_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due    ON webhook_deliveries(next_attempt_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_hook   ON webhook_deliveries(webhook_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_event  ON webhook_deliveries(event_id);

-- ── dev only ──────────────────────────────────────────────────────────────
-- seq gives the mailbox a stable arrival order (created_at has millisecond resolution only).
CREATE TABLE IF NOT EXISTS dev_outbox (
  id         TEXT PRIMARY KEY,
  to_addr    TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  links      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  html       TEXT,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_dev_outbox_to ON dev_outbox(to_addr, seq DESC);
${security()}`;
