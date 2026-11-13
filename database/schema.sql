-- ============================================================================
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
-- alters or drops an existing table. Schema CHANGES come as new migrations (npm run migrate, or `npm run migrate -- --print` and paste).
--
-- Notes: timestamps are TEXT holding ISO-8601 UTC strings (ADR-0013); money is BIGINT in minor units; e-mail uniqueness is a unique
-- index on lower(email); schema_migrations lists the migrations this file already contains, so the server does not ask for them again.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);

-- ── 0001_init ─────────────────────────────────────────────────────────────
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
CREATE OR REPLACE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION cashew_forbid_mutation();
CREATE OR REPLACE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION cashew_forbid_mutation();
CREATE OR REPLACE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION cashew_forbid_mutation();
CREATE OR REPLACE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION cashew_forbid_mutation();

-- ── Row Level Security: deny-all for everybody except the application role ─
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE mfa_backup_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE kyc_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE dev_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE payout_account_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON schema_migrations;
CREATE POLICY cashew_app_access ON schema_migrations FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON accounts;
CREATE POLICY cashew_app_access ON accounts FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON users;
CREATE POLICY cashew_app_access ON users FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON sessions;
CREATE POLICY cashew_app_access ON sessions FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON login_challenges;
CREATE POLICY cashew_app_access ON login_challenges FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON login_attempts;
CREATE POLICY cashew_app_access ON login_attempts FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON email_tokens;
CREATE POLICY cashew_app_access ON email_tokens FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON mfa_backup_codes;
CREATE POLICY cashew_app_access ON mfa_backup_codes FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON audit_log;
CREATE POLICY cashew_app_access ON audit_log FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON kyc_documents;
CREATE POLICY cashew_app_access ON kyc_documents FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON bank_accounts;
CREATE POLICY cashew_app_access ON bank_accounts FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON ledger_entries;
CREATE POLICY cashew_app_access ON ledger_entries FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON payouts;
CREATE POLICY cashew_app_access ON payouts FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON api_keys;
CREATE POLICY cashew_app_access ON api_keys FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON webhooks;
CREATE POLICY cashew_app_access ON webhooks FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON dev_outbox;
CREATE POLICY cashew_app_access ON dev_outbox FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON idempotency_keys;
CREATE POLICY cashew_app_access ON idempotency_keys FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON provider_events;
CREATE POLICY cashew_app_access ON provider_events FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON pending_registrations;
CREATE POLICY cashew_app_access ON pending_registrations FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON checkout_sessions;
CREATE POLICY cashew_app_access ON checkout_sessions FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON payments;
CREATE POLICY cashew_app_access ON payments FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON webhook_events;
CREATE POLICY cashew_app_access ON webhook_events FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON webhook_deliveries;
CREATE POLICY cashew_app_access ON webhook_deliveries FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON payout_account_requests;
CREATE POLICY cashew_app_access ON payout_account_requests FOR ALL TO cashew_app USING (true) WITH CHECK (true);

-- ── privileges ────────────────────────────────────────────────────────────
-- Supabase grants new tables to anon / authenticated / service_role by default and exposes them through its Data API. Take all of it back,
-- for today's objects and for the ones created later. (Identity columns need no sequence privilege: INSERT is enough.)
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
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
GRANT SELECT ON schema_migrations TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON accounts TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON users TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON login_challenges TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON login_attempts TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_tokens TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_backup_codes TO cashew_app;
GRANT SELECT, INSERT ON audit_log TO cashew_app;
GRANT SELECT, INSERT, DELETE ON kyc_documents TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON bank_accounts TO cashew_app;
GRANT SELECT, INSERT ON ledger_entries TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON payouts TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON api_keys TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON webhooks TO cashew_app;
GRANT SELECT, INSERT, DELETE ON dev_outbox TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO cashew_app;
GRANT SELECT, INSERT, DELETE ON provider_events TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON pending_registrations TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON checkout_sessions TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON payments TO cashew_app;
GRANT SELECT, INSERT, DELETE ON webhook_events TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON webhook_deliveries TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON payout_account_requests TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0001_init', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0002_admin_console ────────────────────────────────────────────────────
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
ALTER TABLE staff_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_login_challenges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON staff_users;
CREATE POLICY cashew_app_access ON staff_users FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON staff_sessions;
CREATE POLICY cashew_app_access ON staff_sessions FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON staff_login_challenges;
CREATE POLICY cashew_app_access ON staff_login_challenges FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON staff_users FROM %I', r);
      EXECUTE format('REVOKE ALL ON staff_sessions FROM %I', r);
      EXECUTE format('REVOKE ALL ON staff_login_challenges FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON staff_users FROM PUBLIC;
REVOKE ALL ON staff_sessions FROM PUBLIC;
REVOKE ALL ON staff_login_challenges FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON staff_users TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_sessions TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_login_challenges TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0002_admin_console', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

COMMIT;
