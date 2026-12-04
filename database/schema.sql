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

-- ── 0003_fee_rules ────────────────────────────────────────────────────────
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
  ('fee_default_usd', NULL, '*', 'USD', 0, 290, 30, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'system'),
  ('fee_default_eur', NULL, '*', 'EUR', 0, 150, 25, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'system')
ON CONFLICT DO NOTHING;

-- ── the rate a payment was charged, frozen at payment time ─────────────────
-- NULL percent / fixed = a payment from before this migration (its fee column is the truth). A rule that changes later never rewrites history.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS installments    INTEGER NOT NULL DEFAULT 1;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee_percent_bps INTEGER;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee_fixed       BIGINT;

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE fee_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON fee_rules;
CREATE POLICY cashew_app_access ON fee_rules FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON fee_rules FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON fee_rules FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON fee_rules TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0003_fee_rules', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0004_account_block ────────────────────────────────────────────────────
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blocked_at   TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blocked_by   TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS block_reason TEXT;

-- The three columns always change together: a block has a time and an author, an active account has none of them.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_block_consistent') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_block_consistent
      CHECK ((blocked_at IS NULL AND blocked_by IS NULL AND block_reason IS NULL) OR (blocked_at IS NOT NULL AND blocked_by IS NOT NULL));
  END IF;
END
$$;

-- Few accounts are ever blocked: a partial index keeps the overview count and the "blocked only" filter cheap.
CREATE INDEX IF NOT EXISTS idx_accounts_blocked ON accounts(blocked_at) WHERE blocked_at IS NOT NULL;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0004_account_block', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0005_usdt_payouts ─────────────────────────────────────────────────────
-- ── payout accounts are wallets ───────────────────────────────────────────
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS network      TEXT;
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS address_hash TEXT;   -- HMAC of network + address: duplicates are found without decrypting
ALTER TABLE bank_accounts ALTER COLUMN currency DROP NOT NULL;          -- a wallet has no currency (the CHECK still allows only USD / EUR when set)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_accounts_network_chk') THEN
    ALTER TABLE bank_accounts ADD CONSTRAINT bank_accounts_network_chk CHECK (network IS NULL OR network IN ('tron','ethereum','bsc','polygon','solana'));
  END IF;
END
$$;

-- Retire what was a bank account: it can no longer receive a withdrawal. Rows are kept (payouts refer to them).
UPDATE bank_accounts SET deleted_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE network IS NULL AND deleted_at IS NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_accounts_wallet_chk') THEN
    -- every ACTIVE payout account is a wallet
    ALTER TABLE bank_accounts ADD CONSTRAINT bank_accounts_wallet_chk CHECK (deleted_at IS NOT NULL OR (network IS NOT NULL AND address_hash IS NOT NULL));
  END IF;
END
$$;

-- No more "one account per currency": the same wallet (network + address) cannot be registered twice while it is active. The limit on how many wallets a
-- merchant may have is enforced by the service, under the account row's lock.
DROP INDEX IF EXISTS idx_bank_one_per_currency;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_account_wallet ON bank_accounts(account_id, network, address_hash)
  WHERE deleted_at IS NULL AND status IN ('in_review','approved');
CREATE INDEX IF NOT EXISTS idx_bank_status ON bank_accounts(status, created_at) WHERE deleted_at IS NULL;

-- ── "add a payout account" requests hold a wallet now ─────────────────────
ALTER TABLE payout_account_requests ADD COLUMN IF NOT EXISTS network TEXT;
ALTER TABLE payout_account_requests ALTER COLUMN currency DROP NOT NULL;
DELETE FROM payout_account_requests WHERE network IS NULL;               -- a pending bank request cannot be completed any more
DROP INDEX IF EXISTS idx_payout_request_user_currency;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_request_user ON payout_account_requests(user_id);   -- a new request replaces the previous one

-- ── withdrawals ───────────────────────────────────────────────────────────
-- amount stays what left the balance (gross, in the balance's currency). The rest is frozen when the withdrawal is requested:
--   fee          the flat fee in US cents, deducted from the amount
--   usdt_amount  what is sent, in USDT cents (gross in USD − fee)
--   fx_rate_ppm  USD per 1 unit of the balance currency, in millionths (1000000 for USD)
--   address_enc  the destination address, encrypted (AAD "payout:<id>"): the merchant may remove the wallet later, the withdrawal still knows where to go
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS network      TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS address_enc  TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS fee          BIGINT NOT NULL DEFAULT 0;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS usdt_amount  BIGINT NOT NULL DEFAULT 0;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS fx_rate_ppm  BIGINT NOT NULL DEFAULT 1000000;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS tx_hash      TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS processed_at TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS processed_by TEXT;   -- the staff id
-- Idempotency of the request: the client sends a key, a retry or a double click with the same key and the same body returns this withdrawal and
-- never creates a second one (the same key with another body is a conflict). The unique index backs it up when two requests race.
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS request_hash    TEXT;   -- sha256 of the request (mode, currency, amount, wallet)
-- Payouts from before this migration were paid 1:1 in their own currency, with no fee.
UPDATE payouts SET usdt_amount = amount WHERE usdt_amount = 0 AND fee = 0 AND network IS NULL AND address_enc IS NULL;
ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_status_check;
ALTER TABLE payouts ADD CONSTRAINT payouts_status_check CHECK (status IN ('pending','in_transit','paid','failed','canceled'));
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payouts_network_chk') THEN
    ALTER TABLE payouts ADD CONSTRAINT payouts_network_chk CHECK (network IS NULL OR network IN ('tron','ethereum','bsc','polygon','solana'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payouts_amounts_chk') THEN
    ALTER TABLE payouts ADD CONSTRAINT payouts_amounts_chk CHECK (amount > 0 AND fee >= 0 AND usdt_amount >= 0 AND fx_rate_ppm > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payouts_idempotency_chk') THEN
    ALTER TABLE payouts ADD CONSTRAINT payouts_idempotency_chk CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 16 AND 64 AND request_hash IS NOT NULL));
  END IF;
END
$$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_idempotency ON payouts(account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
-- one blockchain transaction pays one withdrawal: a hash cannot be attached twice
CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_tx_hash ON payouts(tx_hash) WHERE tx_hash IS NOT NULL;
-- the withdrawal desk: live withdrawals by status, oldest first
CREATE INDEX IF NOT EXISTS idx_payouts_desk ON payouts(status, created_at, id) WHERE mode = 'live';

-- ── the withdrawal terms ──────────────────────────────────────────────────
-- A merchant's own fee (US cents) overrides the platform's; NULL = use the platform's.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS payout_fee_usd BIGINT;
-- A merchant's own limits (US cents of the USD value of a withdrawal); NULL = the platform's. The daily one is a rolling 24 hours.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS payout_max_usd       BIGINT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS payout_daily_max_usd BIGINT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_payout_fee_chk') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_payout_fee_chk CHECK (payout_fee_usd IS NULL OR payout_fee_usd BETWEEN 0 AND 100000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_payout_limits_chk') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_payout_limits_chk CHECK (
      (payout_max_usd IS NULL OR payout_max_usd BETWEEN 100 AND 1000000000) AND (payout_daily_max_usd IS NULL OR payout_daily_max_usd BETWEEN 100 AND 1000000000));
  END IF;
END
$$;

-- ONE row (id = 1). Default: US$5.00 per withdrawal, a minimum of US$100.00 / €100.00 (in the balance's own currency), no EUR→USD rate (EUR balances cannot be withdrawn until staff set one).
CREATE TABLE IF NOT EXISTS payout_settings (
  id               SMALLINT PRIMARY KEY CHECK (id = 1),
  fee_usd          BIGINT NOT NULL DEFAULT 500 CHECK (fee_usd BETWEEN 0 AND 100000),
  min_usd          BIGINT NOT NULL DEFAULT 10000 CHECK (min_usd BETWEEN 100 AND 1000000),   -- the smallest USD withdrawal (US cents)
  min_eur          BIGINT NOT NULL DEFAULT 10000 CHECK (min_eur BETWEEN 100 AND 1000000),   -- the smallest EUR withdrawal (euro cents)
  eur_usd_rate_ppm BIGINT CHECK (eur_usd_rate_ppm IS NULL OR eur_usd_rate_ppm BETWEEN 100000 AND 10000000),
  -- limits (US cents of the USD value): one withdrawal, and everything requested in a rolling 24 hours (pending ones count)
  max_withdrawal_usd  BIGINT NOT NULL DEFAULT 5000000  CHECK (max_withdrawal_usd BETWEEN 100 AND 1000000000),
  max_daily_usd       BIGINT NOT NULL DEFAULT 10000000 CHECK (max_daily_usd BETWEEN 100 AND 1000000000),
  -- anti-takeover pauses, in hours (0 = off): a wallet cannot receive a LIVE withdrawal for this long after it was approved, and nothing can be
  -- withdrawn for this long after the password or the two-factor authentication changed
  wallet_cooloff_hours INTEGER NOT NULL DEFAULT 24 CHECK (wallet_cooloff_hours BETWEEN 0 AND 720),
  security_pause_hours INTEGER NOT NULL DEFAULT 24 CHECK (security_pause_hours BETWEEN 0 AND 720),
  rate_updated_at  TEXT,
  updated_at       TEXT,
  updated_by       TEXT
);
INSERT INTO payout_settings (id, fee_usd, min_usd, min_eur) VALUES (1, 500, 10000, 10000) ON CONFLICT DO NOTHING;

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE payout_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON payout_settings;
CREATE POLICY cashew_app_access ON payout_settings FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON payout_settings FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON payout_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON payout_settings TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0005_usdt_payouts', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0006_kyc_document_kinds ───────────────────────────────────────────────
ALTER TABLE kyc_documents ADD COLUMN IF NOT EXISTS kind TEXT;
ALTER TABLE kyc_documents ADD COLUMN IF NOT EXISTS side TEXT;

-- the slot list gains 'company_tax_registration'
ALTER TABLE kyc_documents DROP CONSTRAINT IF EXISTS kyc_documents_type_check;
ALTER TABLE kyc_documents ADD CONSTRAINT kyc_documents_type_check
  CHECK (type IN ('identity_document','proof_of_address','company_registration','company_tax_registration'));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kyc_documents_kind_side_valid') THEN
    ALTER TABLE kyc_documents ADD CONSTRAINT kyc_documents_kind_side_valid
      CHECK (
        (kind IS NULL AND side IS NULL)
        OR (kind IS NOT NULL AND side IS NOT NULL AND kind ~ '^[a-z0-9_]{1,40}$' AND side IN ('front','back','single'))
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_kyc_documents_slot_side ON kyc_documents(account_id, type, kind, side) WHERE kind IS NOT NULL;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0006_kyc_document_kinds', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0007_acquirer_credentials ─────────────────────────────────────────────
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
ALTER TABLE acquirer_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON acquirer_credentials;
CREATE POLICY cashew_app_access ON acquirer_credentials FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON acquirer_credentials FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON acquirer_credentials FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON acquirer_credentials TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0007_acquirer_credentials', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0008_notifications_campaigns ──────────────────────────────────────────
-- ── in-app notifications ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  body       TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 600),
  kind       TEXT NOT NULL CHECK (kind IN ('info','success','warning','important')),
  link       TEXT CHECK (link IS NULL OR link ~ '^/[^/]'  OR link = '/'),
  status     TEXT NOT NULL CHECK (status IN ('draft','sent','deleted')),
  audience   TEXT NOT NULL DEFAULT '{}',          -- JSON of the filters that were used (kept for the history)
  expires_at TEXT,
  created_by TEXT,                                -- staff id, or NULL for a notification the platform raised itself
  created_at TEXT NOT NULL,
  sent_at    TEXT,
  recipients INTEGER NOT NULL DEFAULT 0 CHECK (recipients >= 0)
);
CREATE INDEX IF NOT EXISTS idx_notifications_status_created ON notifications(status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS notification_recipients (
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL,                  -- = the notification's sent_at: the bell lists by it
  read_at         TEXT,
  PRIMARY KEY (notification_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_notif_recipients_account ON notification_recipients(account_id, created_at DESC, notification_id DESC);
CREATE INDEX IF NOT EXISTS idx_notif_recipients_unread  ON notification_recipients(account_id) WHERE read_at IS NULL;

-- ── e-mail campaigns ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS campaigns (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  subject      TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 120),
  preheader    TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL,                     -- the safe markup source (never HTML): see shared/src/campaign-markup.ts
  type         TEXT NOT NULL CHECK (type IN ('marketing','service')),
  status       TEXT NOT NULL CHECK (status IN ('draft','scheduled','sending','paused','sent','canceled','failed')),
  audience     TEXT NOT NULL DEFAULT '{}',
  scheduled_at TEXT,
  started_at   TEXT,
  completed_at TEXT,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_campaigns_created ON campaigns(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_active  ON campaigns(status) WHERE status IN ('scheduled','sending');

-- One row per (campaign, user): the unit of work. 'sending' is a lease: a row that stays there past the lease means the process died after
-- claiming it, and it is closed as failed ('interrupted') instead of being sent again - at most once, never twice.
CREATE TABLE IF NOT EXISTS campaign_recipients (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('queued','sending','sent','failed','skipped')),
  error       TEXT,                               -- a short fixed code, never a provider message or an address
  claimed_at  TEXT,
  sent_at     TEXT,
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_status ON campaign_recipients(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_sent   ON campaign_recipients(sent_at) WHERE status = 'sent';

CREATE TABLE IF NOT EXISTS marketing_settings (
  id             TEXT PRIMARY KEY CHECK (id = 'default'),
  per_second     INTEGER NOT NULL CHECK (per_second BETWEEN 1 AND 10),
  per_day        INTEGER NOT NULL CHECK (per_day BETWEEN 1 AND 5000),
  footer_address TEXT NOT NULL DEFAULT '',
  updated_at     TEXT NOT NULL,
  updated_by     TEXT
);
INSERT INTO marketing_settings (id, per_second, per_day, footer_address, updated_at, updated_by)
VALUES ('default', 2, 500, '', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'system')
ON CONFLICT DO NOTHING;

-- ── consent ───────────────────────────────────────────────────────────────
-- Marketing e-mail needs an opt-in (never pre-ticked). The latest of the two timestamps wins: opted in = opt_in set and not older than opt_out.
ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_in_at  TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_out_at TEXT;
ALTER TABLE pending_registrations ADD COLUMN IF NOT EXISTS marketing_opt_in INTEGER NOT NULL DEFAULT 0;

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON notifications;
CREATE POLICY cashew_app_access ON notifications FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON notification_recipients;
CREATE POLICY cashew_app_access ON notification_recipients FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON campaigns;
CREATE POLICY cashew_app_access ON campaigns FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON campaign_recipients;
CREATE POLICY cashew_app_access ON campaign_recipients FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON marketing_settings;
CREATE POLICY cashew_app_access ON marketing_settings FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON notifications FROM %I', r);
      EXECUTE format('REVOKE ALL ON notification_recipients FROM %I', r);
      EXECUTE format('REVOKE ALL ON campaigns FROM %I', r);
      EXECUTE format('REVOKE ALL ON campaign_recipients FROM %I', r);
      EXECUTE format('REVOKE ALL ON marketing_settings FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON notifications FROM PUBLIC;
REVOKE ALL ON notification_recipients FROM PUBLIC;
REVOKE ALL ON campaigns FROM PUBLIC;
REVOKE ALL ON campaign_recipients FROM PUBLIC;
REVOKE ALL ON marketing_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON notifications TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON notification_recipients TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON campaigns TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON campaign_recipients TO cashew_app;
GRANT SELECT, INSERT, UPDATE ON marketing_settings TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0008_notifications_campaigns', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0010_mbway ────────────────────────────────────────────────────────────
-- ── the new gateway ────────────────────────────────────────────────────────
ALTER TABLE checkout_sessions DROP CONSTRAINT IF EXISTS checkout_sessions_provider_check;
ALTER TABLE checkout_sessions ADD CONSTRAINT checkout_sessions_provider_check CHECK (provider IN ('stripe','sandbox','eaglepay'));
ALTER TABLE acquirer_credentials DROP CONSTRAINT IF EXISTS acquirer_credentials_provider_check;
ALTER TABLE acquirer_credentials ADD CONSTRAINT acquirer_credentials_provider_check CHECK (provider IN ('stripe','eaglepay'));

-- ── which ways a link can be paid ──────────────────────────────────────────
ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS payment_methods TEXT NOT NULL DEFAULT 'card';
ALTER TABLE checkout_sessions DROP CONSTRAINT IF EXISTS checkout_sessions_payment_methods_check;
ALTER TABLE checkout_sessions ADD CONSTRAINT checkout_sessions_payment_methods_check CHECK (payment_methods IN ('card','mbway','card,mbway'));

-- ── MB WAY money on the payment ────────────────────────────────────────────
ALTER TABLE payments ADD COLUMN IF NOT EXISTS vat_amount     BIGINT NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS customer_total BIGINT;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_vat_check;
ALTER TABLE payments ADD CONSTRAINT payments_vat_check CHECK (vat_amount >= 0 AND (customer_total IS NULL OR customer_total = amount + vat_amount));

-- ── MB WAY attempts ────────────────────────────────────────────────────────
-- provider_ref  the payment partner's transaction id (provider 'eaglepay') or the simulator's reference ('sandbox', test mode only).
-- amount        the BASE amount in cents (what the merchant receives, before fees); vat_amount is added on top; total_amount is what the customer pays.
-- phone_masked  '+351 91•••••01'. phone_hash is an HMAC of the number (never the number): it limits how often one phone can be asked.
-- scenario      simulator only: what the test number makes happen.
-- next_check_at when the payment partner is asked next (a lost webhook never leaves a payment unbooked); NULL once the attempt is final.
-- flag          'amount_mismatch' | 'provider_reversal': something staff must look at (the payment was NOT booked / the partner reversed it).
CREATE TABLE IF NOT EXISTS mbway_charges (
  id            TEXT   PRIMARY KEY,                                  -- mbw_...
  session_id    TEXT   NOT NULL REFERENCES checkout_sessions(id) ON DELETE CASCADE,
  account_id    TEXT   NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode          TEXT   NOT NULL CHECK (mode IN ('test','live')),
  provider      TEXT   NOT NULL CHECK (provider IN ('eaglepay','sandbox')),
  provider_ref  TEXT   NOT NULL,
  status        TEXT   NOT NULL CHECK (status IN ('awaiting_approval','succeeded','failed','expired')),
  failure_code  TEXT   CHECK (failure_code IS NULL OR failure_code IN ('mbway_declined','mbway_rejected','mbway_expired')),
  amount        BIGINT NOT NULL CHECK (amount > 0),
  vat_amount    BIGINT NOT NULL CHECK (vat_amount >= 0),
  total_amount  BIGINT NOT NULL,
  vat_rate_bps  INTEGER NOT NULL CHECK (vat_rate_bps >= 0),
  phone_masked  TEXT   NOT NULL,
  phone_hash    TEXT   NOT NULL,
  scenario      TEXT,
  expires_at    TEXT   NOT NULL,
  created_at    TEXT   NOT NULL,
  updated_at    TEXT   NOT NULL,
  next_check_at TEXT,
  checks        INTEGER NOT NULL DEFAULT 0,
  flag          TEXT   CHECK (flag IS NULL OR flag IN ('amount_mismatch','provider_reversal')),
  CHECK (total_amount = amount + vat_amount)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mbway_charges_provider_ref ON mbway_charges(provider, provider_ref);
-- one open attempt per session: a second "pay" while the customer is still being asked is refused by the database itself
CREATE UNIQUE INDEX IF NOT EXISTS uq_mbway_charges_open_session ON mbway_charges(session_id) WHERE status = 'awaiting_approval';
CREATE INDEX IF NOT EXISTS idx_mbway_charges_due ON mbway_charges(next_check_at) WHERE status = 'awaiting_approval';
CREATE INDEX IF NOT EXISTS idx_mbway_charges_phone ON mbway_charges(phone_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_mbway_charges_session ON mbway_charges(session_id, created_at DESC);

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE mbway_charges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON mbway_charges;
CREATE POLICY cashew_app_access ON mbway_charges FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON mbway_charges FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON mbway_charges FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON mbway_charges TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0010_mbway', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0011_db_integrity ─────────────────────────────────────────────────────
-- ── 1. frozen columns and status graphs (application role only) ───────────
-- Every guard returns at once for any other role. The columns are compared through to_jsonb(): a column that does not exist yet compares NULL = NULL.
CREATE OR REPLACE FUNCTION cashew_changed(n anyelement, o anyelement, cols text[]) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $fn$
DECLARE c text;
BEGIN
  FOREACH c IN ARRAY cols LOOP
    IF to_jsonb(n) -> c IS DISTINCT FROM to_jsonb(o) -> c THEN RETURN c; END IF;
  END LOOP;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_changed(anyelement, anyelement, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cashew_changed(anyelement, anyelement, text[]) TO cashew_app;  -- called from the guard triggers, as the invoking role

CREATE OR REPLACE FUNCTION cashew_deny(msg text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  RAISE EXCEPTION '%', msg USING ERRCODE = 'insufficient_privilege';
END
$fn$;
REVOKE ALL ON FUNCTION cashew_deny(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cashew_deny(text) TO cashew_app;

-- Withdrawals: the snapshot taken when it was requested is final; only the processing fields move, along the status graph.
CREATE OR REPLACE FUNCTION cashew_payouts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','mode','currency','amount','fee','usdt_amount','fx_rate_ppm','network','bank_account_id','destination_label','idempotency_key','request_hash','created_at','address_enc']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('payouts.' || c || ' is frozen once a withdrawal exists'); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending'    AND NEW.status IN ('in_transit','paid','failed','canceled'))
    OR (OLD.status = 'in_transit' AND NEW.status IN ('paid','failed'))) THEN
    PERFORM cashew_deny('payouts.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF OLD.status IN ('paid','failed','canceled') AND (NEW.tx_hash IS DISTINCT FROM OLD.tx_hash) THEN
    PERFORM cashew_deny('payouts.tx_hash is frozen once a withdrawal is final');
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_payouts_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER payouts_guard BEFORE UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION cashew_payouts_guard();

-- Payments: amounts and identity never change; once succeeded, neither do the fee and its snapshot (the net can only go down: refunds).
CREATE OR REPLACE FUNCTION cashew_payments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','mode','currency','amount','created_at']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('payments.' || c || ' is frozen once a payment exists'); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'failed'    AND NEW.status = 'succeeded')
    OR (OLD.status = 'succeeded' AND NEW.status = 'refunded')) THEN
    PERFORM cashew_deny('payments.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF OLD.status IN ('succeeded','refunded') THEN
    c := cashew_changed(NEW, OLD, ARRAY['fee','fee_percent_bps','fee_fixed','installments','vat_amount','customer_total']);
    IF c IS NOT NULL THEN PERFORM cashew_deny('payments.' || c || ' is frozen once a payment has succeeded'); END IF;
    IF NEW.net > OLD.net OR NEW.net < 0 THEN PERFORM cashew_deny('payments.net can only decrease once a payment has succeeded'); END IF;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_payments_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER payments_guard BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION cashew_payments_guard();

-- Payout wallets: the address (ciphertext and keyed hash), the network and the owner never change (a wallet is replaced by a NEW row); the review
-- moves along in_review -> approved | rejected, once; the removal date is set once.
CREATE OR REPLACE FUNCTION cashew_wallets_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','currency','account_holder','details_enc','label','network','address_hash','created_at']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('bank_accounts.' || c || ' is frozen once a wallet exists'); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'in_review' AND NEW.status IN ('approved','rejected')) THEN
    PERFORM cashew_deny('bank_accounts.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF OLD.reviewed_at IS NOT NULL AND (NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by) THEN
    PERFORM cashew_deny('bank_accounts.reviewed_* is set once');
  END IF;
  IF NEW.reviewed_at IS NOT NULL AND NEW.reviewed_at !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' THEN PERFORM cashew_deny('bank_accounts.reviewed_at must be an ISO-8601 instant'); END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN PERFORM cashew_deny('bank_accounts.deleted_at is set once'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_wallets_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER bank_accounts_guard BEFORE UPDATE ON bank_accounts FOR EACH ROW EXECUTE FUNCTION cashew_wallets_guard();

-- ── 2. the ledger ─────────────────────────────────────────────────────────
-- Signs and bounds. Existing rows are checked (VALIDATE), so a database that already holds odd rows stops here instead of carrying them on.
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_amount_sign;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_amount_sign CHECK (
     (type = 'payment' AND amount > 0)
  OR (type = 'fee'     AND amount <= 0)
  OR (type = 'refund'  AND amount < 0)
  OR  type IN ('payout','adjustment')) NOT VALID;
ALTER TABLE ledger_entries VALIDATE CONSTRAINT ledger_amount_sign;
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_amount_bound;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_amount_bound CHECK (amount BETWEEN -10000000000000 AND 10000000000000) NOT VALID;
ALTER TABLE ledger_entries VALIDATE CONSTRAINT ledger_amount_bound;

-- One entry per payment, per fee, and per direction of a withdrawal (the debit, the credit-back): a replayed booking cannot double-credit.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_payment      ON ledger_entries (ref_id) WHERE type = 'payment';
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_fee          ON ledger_entries (ref_id) WHERE type = 'fee';
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_payout_debit ON ledger_entries (ref_id) WHERE type = 'payout' AND amount < 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_payout_back  ON ledger_entries (ref_id) WHERE type = 'payout' AND amount > 0;

-- What the application role may add to the ledger: only what a record of the same account, mode and currency explains.
CREATE OR REPLACE FUNCTION cashew_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE p record; refunded bigint;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.type = 'adjustment' THEN PERFORM cashew_deny('ledger_entries: adjustments are a staff-only operation'); END IF;
  IF NEW.ref_id IS NULL THEN PERFORM cashew_deny('ledger_entries.ref_id is required'); END IF;
  IF NEW.type IN ('payment','fee','refund') THEN
    SELECT account_id, mode, currency, amount, fee, status INTO p FROM payments WHERE id = NEW.ref_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency OR p.status NOT IN ('succeeded','refunded') THEN
      PERFORM cashew_deny('ledger_entries.' || NEW.type || ' needs a succeeded payment of the same account, mode and currency');
    END IF;
    IF NEW.type = 'payment' AND NEW.amount <> p.amount THEN PERFORM cashew_deny('ledger_entries.payment must equal the payment amount'); END IF;
    IF NEW.type = 'fee' AND -NEW.amount <> p.fee THEN PERFORM cashew_deny('ledger_entries.fee must equal the payment fee'); END IF;
    IF NEW.type = 'refund' THEN
      SELECT COALESCE(-SUM(amount), 0) INTO refunded FROM ledger_entries WHERE type = 'refund' AND ref_id = NEW.ref_id;
      IF refunded - NEW.amount > p.amount THEN PERFORM cashew_deny('ledger_entries.refund would exceed the payment amount'); END IF;
    END IF;
  ELSIF NEW.type = 'payout' THEN
    SELECT account_id, mode, currency, amount, status INTO p FROM payouts WHERE id = NEW.ref_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency THEN
      PERFORM cashew_deny('ledger_entries.payout needs a withdrawal of the same account, mode and currency');
    END IF;
    IF NEW.amount < 0 AND -NEW.amount <> p.amount THEN PERFORM cashew_deny('ledger_entries.payout debit must equal the withdrawal amount'); END IF;
    IF NEW.amount > 0 AND (NEW.amount <> p.amount OR p.status NOT IN ('failed','canceled')) THEN
      PERFORM cashew_deny('ledger_entries.payout credit-back needs a failed or canceled withdrawal of the same amount');
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_ledger_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER ledger_entries_guard BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION cashew_ledger_guard();

-- ── 3. deleting an account can never cascade through the financial records ─
DO $do$
DECLARE t text; c record;
BEGIN
  FOREACH t IN ARRAY ARRAY['payments','payouts','ledger_entries','bank_accounts','checkout_sessions'] LOOP
    FOR c IN SELECT conname FROM pg_constraint
             WHERE conrelid = ('public.' || t)::regclass AND contype = 'f' AND confrelid = 'public.accounts'::regclass AND confdeltype = 'c' LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE RESTRICT', t, c.conname);
    END LOOP;
  END LOOP;
END
$do$;

-- ── 4. timestamps that decide security outcomes are well-formed ───────────
DO $do$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('sessions', 'expires_at', false), ('sessions', 'last_seen_at', false), ('sessions', 'created_at', false), ('sessions', 'reauth_at', true), ('sessions', 'revoked_at', true), ('staff_sessions', 'expires_at', false), ('staff_sessions', 'last_seen_at', false), ('staff_sessions', 'created_at', false), ('staff_sessions', 'step_up_at', true), ('staff_sessions', 'revoked_at', true), ('login_attempts', 'window_start', false), ('login_attempts', 'locked_until', true), ('email_tokens', 'expires_at', false), ('login_challenges', 'expires_at', false), ('staff_login_challenges', 'expires_at', false), ('pending_registrations', 'expires_at', false), ('payout_account_requests', 'expires_at', false)) AS v(tbl, col, nullable) LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || r.tbl)::regclass AND conname = 'iso_' || r.col) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID', r.tbl, 'iso_' || r.col,
        CASE WHEN r.nullable THEN format('%I IS NULL OR %I ~ ''^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$''', r.col, r.col)
             ELSE format('%I ~ ''^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$''', r.col) END);
    END IF;
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', r.tbl, 'iso_' || r.col);
  END LOOP;
END
$do$;

-- ── 5. the Data API roles ─────────────────────────────────────────────────
-- anon / authenticated cannot even resolve names in schema public. PUBLIC's USAGE has to go too (a role keeps whatever PUBLIC has), so the roles that
-- legitimately work in the schema get it explicitly first. Functions created from now on are not executable by PUBLIC, anon or authenticated.
-- service_role is NOT touched: other tools in the same Supabase project may use it (see docs/security.md).
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'service_role', 'supabase_admin', 'supabase_read_only_user', 'supabase_etl_admin', 'dashboard_user', 'authenticator', 'cashew_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r); END IF;
  END LOOP;
  REVOKE USAGE ON SCHEMA public FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE USAGE ON SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0011_db_integrity', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0012_http_hardening ───────────────────────────────────────────────────
ALTER TABLE login_attempts ADD COLUMN IF NOT EXISTS subject TEXT;
CREATE INDEX IF NOT EXISTS idx_login_attempts_subject ON login_attempts(subject) WHERE subject IS NOT NULL;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0012_http_hardening', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0013_crypto_audit_privacy ─────────────────────────────────────────────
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
ALTER TABLE audit_checkpoints ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON audit_checkpoints;
CREATE POLICY cashew_app_access ON audit_checkpoints FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON audit_checkpoints FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON audit_checkpoints FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON audit_checkpoints TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0013_crypto_audit_privacy', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0014_staff_invites ────────────────────────────────────────────────────
-- ── permissions as data ───────────────────────────────────────────────────
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_permissions_json;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_permissions_json CHECK (permissions LIKE '[%]');

ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_check CHECK (role IN ('support','reviewer','admin','custom'));

-- Only members that have not been given a list yet (the default) are backfilled, so running this again never overwrites a real choice.
UPDATE staff_users SET permissions = '["merchants:read","payments:read","payout_accounts:read","fees:read","payouts:read"]'  WHERE permissions = '[]' AND role = 'support';
UPDATE staff_users SET permissions = '["merchants:read","payments:read","payout_accounts:read","kyc:review","payout_accounts:review","fees:read","merchants:block","payouts:read","payouts:process"]' WHERE permissions = '[]' AND role = 'reviewer';
UPDATE staff_users SET permissions = '["merchants:read","payments:read","payout_accounts:read","kyc:review","payout_accounts:review","audit:read","staff:manage","fees:read","fees:manage","merchants:block","payouts:read","payouts:process","payout_settings:manage","acquirer:read","acquirer:manage","notifications:manage","marketing:manage"]'    WHERE permissions = '[]' AND role = 'admin';

-- ── invitations ───────────────────────────────────────────────────────────
-- token_hash         sha256 (hex) of the 256-bit token in the e-mailed link; the token itself is never stored.
-- enrolment_secret_enc  the authenticator secret shown to the invitee at the start of the acceptance (AES-256-GCM, AAD "staff-invite:<id>:mfa");
--                    NULL until the link is first opened and again once the invitation is accepted or revoked.
-- attempts           wrong authenticator codes at the acceptance step: the invitation is cancelled after the limit.
CREATE TABLE IF NOT EXISTS staff_invites (
  id                   TEXT PRIMARY KEY,
  email                TEXT NOT NULL,
  permissions          TEXT NOT NULL CHECK (permissions LIKE '[%]'),
  role                 TEXT NOT NULL CHECK (role IN ('support','reviewer','admin','custom')),
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  created_by           TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  last_sent_at         TEXT NOT NULL CHECK (last_sent_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  send_count           INTEGER NOT NULL DEFAULT 1 CHECK (send_count >= 1),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  enrolment_secret_enc TEXT,
  accepted_at          TEXT CHECK (accepted_at IS NULL OR accepted_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  accepted_staff_id    TEXT REFERENCES staff_users(id) ON DELETE RESTRICT,
  revoked_at           TEXT CHECK (revoked_at IS NULL OR revoked_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')
);
-- One OPEN invitation per address (an expired one is revoked when a new one is created).
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_invite_open_email ON staff_invites (lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staff_invites_created ON staff_invites (created_at DESC, id);

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE staff_invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON staff_invites;
CREATE POLICY cashew_app_access ON staff_invites FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON staff_invites FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON staff_invites FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_invites TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0014_staff_invites', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0015_team ─────────────────────────────────────────────────────────────
-- ── who is who on an account ──────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS team_role TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE users ADD COLUMN IF NOT EXISTS team_permissions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by TEXT;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_team_role_check;
ALTER TABLE users ADD CONSTRAINT users_team_role_check CHECK (team_role IN ('owner','admin','member'));
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_team_permissions_json;
ALTER TABLE users ADD CONSTRAINT users_team_permissions_json CHECK (team_permissions LIKE '[%]');
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_disabled_at_iso;
ALTER TABLE users ADD CONSTRAINT users_disabled_at_iso CHECK (disabled_at IS NULL OR disabled_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$');

-- An account that already holds several users keeps the first as its owner; the others keep full access as admins (what they could do so far).
UPDATE users u SET team_role = 'admin'
 WHERE u.team_role = 'owner'
   AND EXISTS (SELECT 1 FROM users o WHERE o.account_id = u.account_id AND o.team_role = 'owner' AND (o.created_at, o.id) < (u.created_at, u.id));

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_one_owner ON users (account_id) WHERE team_role = 'owner';

-- ── invitations ───────────────────────────────────────────────────────────
-- token_hash            sha256 (hex) of the 256-bit token in the e-mailed link; the token itself is never stored.
-- enrolment_secret_enc  the authenticator secret shown to the invitee at the start of the acceptance (AES-256-GCM, AAD "team-invite:<id>:mfa");
--                       NULL until the link is first opened and again once the invitation is accepted or revoked.
-- attempts              wrong authenticator codes at the acceptance step: the invitation is cancelled after the limit.
CREATE TABLE IF NOT EXISTS team_invites (
  id                   TEXT PRIMARY KEY,
  account_id           TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email                TEXT NOT NULL,
  permissions          TEXT NOT NULL CHECK (permissions LIKE '[%]'),
  role                 TEXT NOT NULL CHECK (role IN ('admin','member')),
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  created_by           TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  last_sent_at         TEXT NOT NULL CHECK (last_sent_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  send_count           INTEGER NOT NULL DEFAULT 1 CHECK (send_count >= 1),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  enrolment_secret_enc TEXT,
  accepted_at          TEXT CHECK (accepted_at IS NULL OR accepted_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  accepted_user_id     TEXT REFERENCES users(id) ON DELETE RESTRICT,
  revoked_at           TEXT CHECK (revoked_at IS NULL OR revoked_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')
);
-- One OPEN invitation per address PER ACCOUNT (an expired one is revoked when a new one is created). Per account, so that one account's
-- invitations never tell another account anything about an address.
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_invite_open_email ON team_invites (account_id, lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_team_invites_account ON team_invites (account_id, created_at DESC, id);

-- ── what the database itself refuses (application role only) ──────────────
CREATE OR REPLACE FUNCTION cashew_users_team_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN PERFORM cashew_deny('users.account_id is frozen: a person never moves to another account'); END IF;
  IF NEW.team_role IS DISTINCT FROM OLD.team_role AND (OLD.team_role = 'owner' OR NEW.team_role = 'owner') THEN
    PERFORM cashew_deny('users.team_role: an owner stays the owner and nobody else becomes one');
  END IF;
  IF OLD.team_role = 'owner' AND NEW.disabled_at IS NOT NULL THEN PERFORM cashew_deny('users.disabled_at: the owner of an account cannot be disabled'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_users_team_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER users_team_guard BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION cashew_users_team_guard();

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE team_invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON team_invites;
CREATE POLICY cashew_app_access ON team_invites FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON team_invites FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON team_invites FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON team_invites TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0015_team', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0016_webhook_logs ─────────────────────────────────────────────────────
-- ── the retry policy of an endpoint ───────────────────────────────────────
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS retry_max_attempts INTEGER NOT NULL DEFAULT 8;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS retry_delay_seconds INTEGER;
ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS webhooks_retry_max_attempts_range;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_retry_max_attempts_range CHECK (retry_max_attempts BETWEEN 1 AND 8);
ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS webhooks_retry_delay_range;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_retry_delay_range CHECK (retry_delay_seconds IS NULL OR retry_delay_seconds BETWEEN 30 AND 86400);

-- ── the log of attempts ───────────────────────────────────────────────────
-- response_body is untrusted text from a third party: cut to 2 000 characters, no NUL, shown as plain text only. response_status / error repeat what
-- the delivery row keeps for its LAST attempt, here for EVERY attempt.
CREATE TABLE IF NOT EXISTS webhook_attempts (
  id                    TEXT PRIMARY KEY,                                  -- att_...
  delivery_id           TEXT NOT NULL REFERENCES webhook_deliveries(id) ON DELETE CASCADE,
  attempt               INTEGER NOT NULL CHECK (attempt >= 1),
  at                    TEXT NOT NULL CHECK (at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  response_status       INTEGER CHECK (response_status IS NULL OR response_status BETWEEN 100 AND 599),
  duration_ms           INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  error                 TEXT,                                              -- the same short fixed codes as webhook_deliveries.error
  response_content_type TEXT CHECK (response_content_type IS NULL OR length(response_content_type) <= 200),
  response_location     TEXT CHECK (response_location IS NULL OR length(response_location) <= 500),
  response_body         TEXT CHECK (response_body IS NULL OR length(response_body) <= 2000),
  response_truncated    BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (delivery_id, attempt)
);
CREATE INDEX IF NOT EXISTS idx_webhook_attempts_delivery ON webhook_attempts (delivery_id, attempt);

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE webhook_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON webhook_attempts;
CREATE POLICY cashew_app_access ON webhook_attempts FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON webhook_attempts FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON webhook_attempts FROM PUBLIC;
GRANT SELECT, INSERT ON webhook_attempts TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0016_webhook_logs', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0017_chargebacks ──────────────────────────────────────────────────────
-- ── the dispute ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chargebacks (
  id            TEXT PRIMARY KEY,                                      -- cbk_...
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  payment_id    TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  mode          TEXT NOT NULL CHECK (mode IN ('test','live')),
  currency      TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  amount        BIGINT NOT NULL CHECK (amount > 0 AND amount <= 10000000000),   -- the disputed amount, minor units, never above the payment's
  reason        TEXT NOT NULL CHECK (reason IN ('fraudulent','unrecognized','product_not_received','product_unacceptable','duplicate','subscription_canceled','credit_not_processed','general')),
  source        TEXT NOT NULL CHECK (source IN ('provider','staff','simulation')),
  provider      TEXT,                                                  -- the gateway that reported it, and ITS id of the dispute (dedupe)
  provider_ref  TEXT,
  status        TEXT NOT NULL DEFAULT 'needs_response' CHECK (status IN ('needs_response','under_review','won','lost')),
  opened_at     TEXT NOT NULL CHECK (opened_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  respond_by    TEXT NOT NULL CHECK (respond_by ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  response_kind TEXT CHECK (response_kind IN ('contest','accept')),
  response_text TEXT CHECK (response_text IS NULL OR length(response_text) <= 4000),
  responded_at  TEXT CHECK (responded_at IS NULL OR responded_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  responded_by  TEXT REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at   TEXT CHECK (resolved_at IS NULL OR resolved_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  resolved_by   TEXT REFERENCES staff_users(id) ON DELETE RESTRICT,
  registered_by TEXT REFERENCES staff_users(id) ON DELETE RESTRICT,    -- the staff member who registered it (source = staff)
  CONSTRAINT chargebacks_answer_together CHECK ((response_kind IS NULL) = (responded_at IS NULL) AND (response_kind IS NULL) = (responded_by IS NULL)),
  CONSTRAINT chargebacks_resolved_together CHECK ((status IN ('won','lost')) = (resolved_at IS NOT NULL))
);
-- One dispute per payment; one row per provider dispute (a webhook delivered twice cannot make two).
CREATE UNIQUE INDEX IF NOT EXISTS uq_chargebacks_payment ON chargebacks (payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chargebacks_provider ON chargebacks (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_chargebacks_account ON chargebacks (account_id, mode, opened_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_chargebacks_open ON chargebacks (respond_by) WHERE status = 'needs_response';
CREATE INDEX IF NOT EXISTS idx_chargebacks_status ON chargebacks (mode, status, opened_at DESC);

-- ── its history (append-only) ─────────────────────────────────────────────
-- data: a short JSON object with the facts of the entry (amounts, the previous status, who), never a secret and never free text typed by the merchant
-- (that is in chargebacks.response_text). 'staff' entries are internal: the merchant API never returns them.
CREATE TABLE IF NOT EXISTS chargeback_events (
  seq           BIGINT GENERATED ALWAYS AS IDENTITY,                   -- the order things happened in (several entries can share one millisecond)
  id            TEXT PRIMARY KEY,                                      -- cbe_...
  chargeback_id TEXT NOT NULL REFERENCES chargebacks(id) ON DELETE RESTRICT,
  at            TEXT NOT NULL CHECK (at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  type          TEXT NOT NULL CHECK (type IN ('opened','responded','response_updated','status_changed','funds_debited','funds_returned','note')),
  visibility    TEXT NOT NULL CHECK (visibility IN ('merchant','staff')),
  actor_kind    TEXT NOT NULL CHECK (actor_kind IN ('system','merchant','staff')),
  actor_id      TEXT,
  data          TEXT NOT NULL DEFAULT '{}' CHECK (data LIKE '{%}' AND length(data) <= 4000),
  note          TEXT CHECK (note IS NULL OR length(note) <= 2000)      -- a staff note (visibility = staff) or the note that came with a decision
);
CREATE INDEX IF NOT EXISTS idx_chargeback_events_cb ON chargeback_events (chargeback_id, seq);
-- The sequence behind `seq` is not for the Data API roles (an identity column needs no privilege on its sequence to be filled). Revoked here, as migration
-- 0011 does for every sequence that existed then, so that pasting the whole schema a second time changes nothing.
DO $do$
BEGIN
  EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', pg_get_serial_sequence('chargeback_events', 'seq'));
END
$do$;

-- ── the ledger learns two entry types ─────────────────────────────────────
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_entries_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_type_check
  CHECK (type IN ('payment','fee','refund','payout','adjustment','chargeback','chargeback_reversal'));
-- Signs: a chargeback is always a debit, its reversal always a credit (0011's rule, with the two new types).
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_amount_sign;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_amount_sign CHECK (
     (type = 'payment' AND amount > 0)
  OR (type = 'fee'     AND amount <= 0)
  OR (type = 'refund'  AND amount < 0)
  OR (type = 'chargeback' AND amount < 0)
  OR (type = 'chargeback_reversal' AND amount > 0)
  OR  type IN ('payout','adjustment')) NOT VALID;
ALTER TABLE ledger_entries VALIDATE CONSTRAINT ledger_amount_sign;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_chargeback          ON ledger_entries (ref_id) WHERE type = 'chargeback';
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_chargeback_reversal ON ledger_entries (ref_id) WHERE type = 'chargeback_reversal';

-- The guard of 0011, with the two new branches. (Written whole: CREATE OR REPLACE.)
CREATE OR REPLACE FUNCTION cashew_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE p record; c record; refunded bigint;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.type = 'adjustment' THEN PERFORM cashew_deny('ledger_entries: adjustments are a staff-only operation'); END IF;
  IF NEW.ref_id IS NULL THEN PERFORM cashew_deny('ledger_entries.ref_id is required'); END IF;
  IF NEW.type IN ('payment','fee','refund') THEN
    SELECT account_id, mode, currency, amount, fee, status INTO p FROM payments WHERE id = NEW.ref_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency OR p.status NOT IN ('succeeded','refunded') THEN
      PERFORM cashew_deny('ledger_entries.' || NEW.type || ' needs a succeeded payment of the same account, mode and currency');
    END IF;
    IF NEW.type = 'payment' AND NEW.amount <> p.amount THEN PERFORM cashew_deny('ledger_entries.payment must equal the payment amount'); END IF;
    IF NEW.type = 'fee' AND -NEW.amount <> p.fee THEN PERFORM cashew_deny('ledger_entries.fee must equal the payment fee'); END IF;
    IF NEW.type = 'refund' THEN
      SELECT COALESCE(-SUM(amount), 0) INTO refunded FROM ledger_entries WHERE type = 'refund' AND ref_id = NEW.ref_id;
      IF refunded - NEW.amount > p.amount THEN PERFORM cashew_deny('ledger_entries.refund would exceed the payment amount'); END IF;
    END IF;
  ELSIF NEW.type = 'payout' THEN
    SELECT account_id, mode, currency, amount, status INTO p FROM payouts WHERE id = NEW.ref_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency THEN
      PERFORM cashew_deny('ledger_entries.payout needs a withdrawal of the same account, mode and currency');
    END IF;
    IF NEW.amount < 0 AND -NEW.amount <> p.amount THEN PERFORM cashew_deny('ledger_entries.payout debit must equal the withdrawal amount'); END IF;
    IF NEW.amount > 0 AND (NEW.amount <> p.amount OR p.status NOT IN ('failed','canceled')) THEN
      PERFORM cashew_deny('ledger_entries.payout credit-back needs a failed or canceled withdrawal of the same amount');
    END IF;
  ELSIF NEW.type IN ('chargeback','chargeback_reversal') THEN
    SELECT account_id, mode, currency, amount, status INTO c FROM chargebacks WHERE id = NEW.ref_id;
    IF NOT FOUND OR c.account_id <> NEW.account_id OR c.mode <> NEW.mode OR c.currency <> NEW.currency THEN
      PERFORM cashew_deny('ledger_entries.' || NEW.type || ' needs a chargeback of the same account, mode and currency');
    END IF;
    IF NEW.type = 'chargeback' AND NEW.amount <> -c.amount THEN PERFORM cashew_deny('ledger_entries.chargeback must debit exactly the disputed amount'); END IF;
    IF NEW.type = 'chargeback_reversal' AND (NEW.amount <> c.amount OR c.status <> 'won') THEN
      PERFORM cashew_deny('ledger_entries.chargeback_reversal must credit exactly the disputed amount of a WON chargeback');
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_ledger_guard() FROM PUBLIC;

-- ── what the database itself refuses about a chargeback (application role only) ──
CREATE OR REPLACE FUNCTION cashew_chargebacks_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE p record; c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT account_id, mode, currency, amount, status INTO p FROM payments WHERE id = NEW.payment_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency OR p.status NOT IN ('succeeded','refunded') THEN
      PERFORM cashew_deny('chargebacks: needs a succeeded payment of the same account, mode and currency');
    END IF;
    IF NEW.amount > p.amount THEN PERFORM cashew_deny('chargebacks.amount cannot exceed the payment amount'); END IF;
    IF NEW.status <> 'needs_response' OR NEW.response_kind IS NOT NULL THEN PERFORM cashew_deny('chargebacks: a chargeback starts as needs_response, unanswered'); END IF;
    RETURN NEW;
  END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','payment_id','mode','currency','amount','reason','source','provider','provider_ref','opened_at','respond_by','registered_by']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('chargebacks.' || c || ' is frozen once a chargeback exists'); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'needs_response' AND NEW.status IN ('under_review','won','lost')) OR (OLD.status = 'under_review' AND NEW.status IN ('won','lost'))) THEN
    PERFORM cashew_deny('chargebacks.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF OLD.status IN ('won','lost') AND (NEW.response_kind IS DISTINCT FROM OLD.response_kind OR NEW.response_text IS DISTINCT FROM OLD.response_text
       OR NEW.responded_at IS DISTINCT FROM OLD.responded_at OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by) THEN
    PERFORM cashew_deny('chargebacks: a resolved chargeback is final');
  END IF;
  IF OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN PERFORM cashew_deny('chargebacks.resolved_at is set once'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_chargebacks_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER chargebacks_guard BEFORE INSERT OR UPDATE ON chargebacks FOR EACH ROW EXECUTE FUNCTION cashew_chargebacks_guard();

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE chargebacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE chargeback_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON chargebacks;
CREATE POLICY cashew_app_access ON chargebacks FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON chargeback_events;
CREATE POLICY cashew_app_access ON chargeback_events FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON chargebacks FROM %I', r);
      EXECUTE format('REVOKE ALL ON chargeback_events FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON chargebacks FROM PUBLIC;
REVOKE ALL ON chargeback_events FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON chargebacks TO cashew_app;
GRANT SELECT, INSERT ON chargeback_events TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0017_chargebacks', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0018_reserves ─────────────────────────────────────────────────────────
-- ── the terms of each merchant (everybody starts at 0 %) ──────────────────
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reserve_bps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reserve_hold_days INTEGER NOT NULL DEFAULT 90;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reserve_locked_at TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reserve_locked_by TEXT REFERENCES staff_users(id) ON DELETE RESTRICT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reserve_lock_reason TEXT;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_reserve_bps_range;
ALTER TABLE accounts ADD CONSTRAINT accounts_reserve_bps_range CHECK (reserve_bps BETWEEN 0 AND 10000);
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_reserve_hold_range;
ALTER TABLE accounts ADD CONSTRAINT accounts_reserve_hold_range CHECK (reserve_hold_days BETWEEN 1 AND 90);
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_reserve_lock_together;
ALTER TABLE accounts ADD CONSTRAINT accounts_reserve_lock_together CHECK (
  (reserve_locked_at IS NULL AND reserve_locked_by IS NULL AND reserve_lock_reason IS NULL)
  OR (reserve_locked_at IS NOT NULL AND reserve_locked_by IS NOT NULL AND reserve_locked_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' AND length(reserve_lock_reason) BETWEEN 1 AND 1000));

-- The lock is permanent: once set, the application role can neither clear nor change it.
CREATE OR REPLACE FUNCTION cashew_accounts_reserve_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF OLD.reserve_locked_at IS NOT NULL AND (NEW.reserve_locked_at IS DISTINCT FROM OLD.reserve_locked_at OR NEW.reserve_locked_by IS DISTINCT FROM OLD.reserve_locked_by
      OR NEW.reserve_lock_reason IS DISTINCT FROM OLD.reserve_lock_reason) THEN
    PERFORM cashew_deny('accounts: a reserve locked for fraud stays locked');
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_accounts_reserve_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER accounts_reserve_guard BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION cashew_accounts_reserve_guard();

-- ── one reserve per sale ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS reserves (
  id          TEXT PRIMARY KEY,                                        -- rsv_...
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  payment_id  TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  mode        TEXT NOT NULL CHECK (mode IN ('test','live')),
  currency    TEXT NOT NULL CHECK (currency IN ('USD','EUR')),
  amount      BIGINT NOT NULL CHECK (amount > 0 AND amount <= 10000000000),   -- what was held back from this sale
  percent_bps INTEGER NOT NULL CHECK (percent_bps BETWEEN 1 AND 10000),       -- the merchant's percentage at the time (frozen)
  hold_days   INTEGER NOT NULL CHECK (hold_days BETWEEN 1 AND 90),
  created_at  TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),                      -- the moment of the sale
  release_on  TEXT NOT NULL CHECK (release_on ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  released    BIGINT NOT NULL DEFAULT 0,
  released_at TEXT CHECK (released_at IS NULL OR released_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),       -- the last release
  CONSTRAINT reserves_released_range CHECK (released >= 0 AND released <= amount)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reserves_payment ON reserves (payment_id);
CREATE INDEX IF NOT EXISTS idx_reserves_account ON reserves (account_id, mode, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_reserves_due ON reserves (release_on) WHERE released < amount;

-- ── its history (append-only) ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS reserve_events (
  seq           BIGINT GENERATED ALWAYS AS IDENTITY,
  id            TEXT PRIMARY KEY,                                        -- rse_...
  reserve_id    TEXT NOT NULL REFERENCES reserves(id) ON DELETE RESTRICT,
  at            TEXT NOT NULL CHECK (at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  kind          TEXT NOT NULL CHECK (kind IN ('held','released','covered_chargeback','sale_refunded')),
  amount        BIGINT NOT NULL CHECK (amount > 0),
  actor_kind    TEXT NOT NULL CHECK (actor_kind IN ('system','staff')),
  actor_id      TEXT,
  chargeback_id TEXT REFERENCES chargebacks(id) ON DELETE RESTRICT,
  reason        TEXT CHECK (reason IS NULL OR reason IN ('scheduled','manual','chargeback_lost','sale_refunded')),
  note          TEXT CHECK (note IS NULL OR length(note) <= 1000)
);
CREATE INDEX IF NOT EXISTS idx_reserve_events_reserve ON reserve_events (reserve_id, seq);
DO $do$
BEGIN
  EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', pg_get_serial_sequence('reserve_events', 'seq'));
END
$do$;

-- ── the ledger learns two entry types ─────────────────────────────────────
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_entries_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_type_check
  CHECK (type IN ('payment','fee','refund','payout','adjustment','chargeback','chargeback_reversal','reserve','reserve_release'));
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_amount_sign;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_amount_sign CHECK (
     (type = 'payment' AND amount > 0)
  OR (type = 'fee'     AND amount <= 0)
  OR (type = 'refund'  AND amount < 0)
  OR (type = 'chargeback' AND amount < 0)
  OR (type = 'chargeback_reversal' AND amount > 0)
  OR (type = 'reserve' AND amount < 0)
  OR (type = 'reserve_release' AND amount > 0)
  OR  type IN ('payout','adjustment')) NOT VALID;
ALTER TABLE ledger_entries VALIDATE CONSTRAINT ledger_amount_sign;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_reserve ON ledger_entries (ref_id) WHERE type = 'reserve';

-- The guard of 0011 / 0017 with the two new branches. (Written whole: CREATE OR REPLACE.)
CREATE OR REPLACE FUNCTION cashew_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE p record; c record; r record; refunded bigint; released_sum bigint;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.type = 'adjustment' THEN PERFORM cashew_deny('ledger_entries: adjustments are a staff-only operation'); END IF;
  IF NEW.ref_id IS NULL THEN PERFORM cashew_deny('ledger_entries.ref_id is required'); END IF;
  IF NEW.type IN ('payment','fee','refund') THEN
    SELECT account_id, mode, currency, amount, fee, status INTO p FROM payments WHERE id = NEW.ref_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency OR p.status NOT IN ('succeeded','refunded') THEN
      PERFORM cashew_deny('ledger_entries.' || NEW.type || ' needs a succeeded payment of the same account, mode and currency');
    END IF;
    IF NEW.type = 'payment' AND NEW.amount <> p.amount THEN PERFORM cashew_deny('ledger_entries.payment must equal the payment amount'); END IF;
    IF NEW.type = 'fee' AND -NEW.amount <> p.fee THEN PERFORM cashew_deny('ledger_entries.fee must equal the payment fee'); END IF;
    IF NEW.type = 'refund' THEN
      SELECT COALESCE(-SUM(amount), 0) INTO refunded FROM ledger_entries WHERE type = 'refund' AND ref_id = NEW.ref_id;
      IF refunded - NEW.amount > p.amount THEN PERFORM cashew_deny('ledger_entries.refund would exceed the payment amount'); END IF;
    END IF;
  ELSIF NEW.type = 'payout' THEN
    SELECT account_id, mode, currency, amount, status INTO p FROM payouts WHERE id = NEW.ref_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency THEN
      PERFORM cashew_deny('ledger_entries.payout needs a withdrawal of the same account, mode and currency');
    END IF;
    IF NEW.amount < 0 AND -NEW.amount <> p.amount THEN PERFORM cashew_deny('ledger_entries.payout debit must equal the withdrawal amount'); END IF;
    IF NEW.amount > 0 AND (NEW.amount <> p.amount OR p.status NOT IN ('failed','canceled')) THEN
      PERFORM cashew_deny('ledger_entries.payout credit-back needs a failed or canceled withdrawal of the same amount');
    END IF;
  ELSIF NEW.type IN ('chargeback','chargeback_reversal') THEN
    SELECT account_id, mode, currency, amount, status INTO c FROM chargebacks WHERE id = NEW.ref_id;
    IF NOT FOUND OR c.account_id <> NEW.account_id OR c.mode <> NEW.mode OR c.currency <> NEW.currency THEN
      PERFORM cashew_deny('ledger_entries.' || NEW.type || ' needs a chargeback of the same account, mode and currency');
    END IF;
    IF NEW.type = 'chargeback' AND NEW.amount <> -c.amount THEN PERFORM cashew_deny('ledger_entries.chargeback must debit exactly the disputed amount'); END IF;
    IF NEW.type = 'chargeback_reversal' AND (NEW.amount <> c.amount OR c.status <> 'won') THEN
      PERFORM cashew_deny('ledger_entries.chargeback_reversal must credit exactly the disputed amount of a WON chargeback');
    END IF;
  ELSIF NEW.type IN ('reserve','reserve_release') THEN
    SELECT account_id, mode, currency, amount INTO r FROM reserves WHERE id = NEW.ref_id;
    IF NOT FOUND OR r.account_id <> NEW.account_id OR r.mode <> NEW.mode OR r.currency <> NEW.currency THEN
      PERFORM cashew_deny('ledger_entries.' || NEW.type || ' needs a reserve of the same account, mode and currency');
    END IF;
    IF NEW.type = 'reserve' AND NEW.amount <> -r.amount THEN PERFORM cashew_deny('ledger_entries.reserve must hold exactly the reserve amount'); END IF;
    IF NEW.type = 'reserve_release' THEN
      IF (SELECT reserve_locked_at FROM accounts WHERE id = NEW.account_id) IS NOT NULL THEN
        PERFORM cashew_deny('ledger_entries.reserve_release: this merchant''s reserve is locked permanently');
      END IF;
      SELECT COALESCE(SUM(amount), 0) INTO released_sum FROM ledger_entries WHERE type = 'reserve_release' AND ref_id = NEW.ref_id;
      IF released_sum + NEW.amount > r.amount THEN PERFORM cashew_deny('ledger_entries.reserve_release would release more than was held'); END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_ledger_guard() FROM PUBLIC;

-- ── what the database itself refuses about a reserve (application role only) ──
CREATE OR REPLACE FUNCTION cashew_reserves_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE p record; c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT account_id, mode, currency, amount, status INTO p FROM payments WHERE id = NEW.payment_id;
    IF NOT FOUND OR p.account_id <> NEW.account_id OR p.mode <> NEW.mode OR p.currency <> NEW.currency OR p.status NOT IN ('succeeded','refunded') THEN
      PERFORM cashew_deny('reserves: needs a succeeded payment of the same account, mode and currency');
    END IF;
    IF NEW.amount > p.amount THEN PERFORM cashew_deny('reserves.amount cannot exceed the sale amount'); END IF;
    IF NEW.released <> 0 THEN PERFORM cashew_deny('reserves: a reserve starts with nothing released'); END IF;
    IF NEW.release_on <= NEW.created_at THEN PERFORM cashew_deny('reserves.release_on must be after the sale'); END IF;
    RETURN NEW;
  END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','payment_id','mode','currency','amount','percent_bps','hold_days','created_at','release_on']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('reserves.' || c || ' is frozen once a reserve exists'); END IF;
  IF NEW.released < OLD.released THEN PERFORM cashew_deny('reserves.released can only grow'); END IF;
  -- The row and the ledger always agree: released is exactly what the ledger gave back.
  IF NEW.released IS DISTINCT FROM (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries WHERE type = 'reserve_release' AND ref_id = NEW.id) THEN
    PERFORM cashew_deny('reserves.released must equal the ledger''s releases of this reserve');
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_reserves_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER reserves_guard BEFORE INSERT OR UPDATE ON reserves FOR EACH ROW EXECUTE FUNCTION cashew_reserves_guard();

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE reserves ENABLE ROW LEVEL SECURITY;
ALTER TABLE reserve_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON reserves;
CREATE POLICY cashew_app_access ON reserves FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON reserve_events;
CREATE POLICY cashew_app_access ON reserve_events FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON reserves FROM %I', r);
      EXECUTE format('REVOKE ALL ON reserve_events FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON reserves FROM PUBLIC;
REVOKE ALL ON reserve_events FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON reserves TO cashew_app;
GRANT SELECT, INSERT ON reserve_events TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0018_reserves', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0019_face_verification ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS face_verifications (
  id                TEXT PRIMARY KEY,                                      -- fv_...
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT, -- the person whose address got the e-mail (who submitted the application)
  email_masked      TEXT NOT NULL CHECK (length(email_masked) BETWEEN 4 AND 330),
  token_hash        TEXT NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),   -- SHA-256 of the link's token (256 random bits): the token is never stored
  status            TEXT NOT NULL CHECK (status IN ('sent','opened','recorded','superseded')),
  created_at        TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),             -- when the e-mail was sent
  expires_at        TEXT NOT NULL CHECK (expires_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),             -- created_at + 5 minutes
  opened_at         TEXT CHECK (opened_at IS NULL OR opened_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  recorded_at       TEXT CHECK (recorded_at IS NULL OR recorded_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  consent_at        TEXT CHECK (consent_at IS NULL OR consent_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  privacy_version   TEXT CHECK (privacy_version IS NULL OR length(privacy_version) BETWEEN 1 AND 40),
  video_mime        TEXT CHECK (video_mime IS NULL OR video_mime IN ('video/webm','video/mp4')),
  video_size        BIGINT CHECK (video_size IS NULL OR video_size BETWEEN 1 AND 20971520),
  video_storage_key TEXT CHECK (video_storage_key IS NULL OR video_storage_key ~ '^[A-Za-z0-9_-]{20,64}\.enc$'),
  video_dek_enc     TEXT,                                                  -- the file's data key, wrapped under the key ring
  meta_json         TEXT CHECK (meta_json IS NULL OR (meta_json LIKE '{%}' AND length(meta_json) <= 1000)), -- the timings of the steps
  user_agent        TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 200),
  erased_at         TEXT CHECK (erased_at IS NULL OR erased_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),  -- a privacy request destroyed the recording (the row stays as history)
  CONSTRAINT face_expiry_after_send CHECK (expires_at > created_at),
  CONSTRAINT face_status_shape CHECK (
       (status = 'recorded' AND recorded_at IS NOT NULL)
    OR (status IN ('sent','opened') AND recorded_at IS NULL)
    OR  status = 'superseded'),
  CONSTRAINT face_opened_shape CHECK (status <> 'sent' OR opened_at IS NULL),
  -- the recording's facts come together or not at all
  CONSTRAINT face_recording_together CHECK (
       (recorded_at IS NULL AND consent_at IS NULL AND video_mime IS NULL AND video_size IS NULL AND meta_json IS NULL AND privacy_version IS NULL)
    OR (recorded_at IS NOT NULL AND consent_at IS NOT NULL AND video_mime IS NOT NULL AND video_size IS NOT NULL AND meta_json IS NOT NULL AND privacy_version IS NOT NULL)),
  -- the file and its key: both or neither; neither only before a recording or after its erasure
  CONSTRAINT face_file_together CHECK (
       (video_storage_key IS NULL AND video_dek_enc IS NULL AND (recorded_at IS NULL OR erased_at IS NOT NULL))
    OR (video_storage_key IS NOT NULL AND video_dek_enc IS NOT NULL AND recorded_at IS NOT NULL AND erased_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_face_token ON face_verifications (token_hash);
-- At most ONE live link and ONE recording per account: "the latest verification" is never ambiguous and a second recording cannot exist.
CREATE UNIQUE INDEX IF NOT EXISTS uq_face_live ON face_verifications (account_id) WHERE status IN ('sent','opened');
CREATE UNIQUE INDEX IF NOT EXISTS uq_face_recorded ON face_verifications (account_id) WHERE status = 'recorded';
CREATE INDEX IF NOT EXISTS idx_face_account ON face_verifications (account_id, created_at DESC);

-- ── what the database itself refuses (application role only) ──────────────
CREATE OR REPLACE FUNCTION cashew_face_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text; a record; erasing boolean; recording boolean;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT kyc_country, kyc_status INTO a FROM accounts WHERE id = NEW.account_id;
    IF NOT FOUND OR a.kyc_country IS DISTINCT FROM 'BR' THEN PERFORM cashew_deny('face_verifications: only for Brazilian accounts'); END IF;
    IF a.kyc_status <> 'pending_review' THEN PERFORM cashew_deny('face_verifications: only while the application is under review'); END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND account_id = NEW.account_id) THEN
      PERFORM cashew_deny('face_verifications.user_id must belong to the account');
    END IF;
    IF NEW.status <> 'sent' OR NEW.opened_at IS NOT NULL OR NEW.recorded_at IS NOT NULL OR NEW.erased_at IS NOT NULL OR NEW.video_storage_key IS NOT NULL THEN
      PERFORM cashew_deny('face_verifications: a verification starts as sent, with nothing recorded');
    END IF;
    RETURN NEW;
  END IF;

  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','user_id','token_hash','created_at','expires_at']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('face_verifications.' || c || ' is frozen once a verification exists'); END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'sent'     AND NEW.status IN ('opened','recorded','superseded'))
    OR (OLD.status = 'opened'   AND NEW.status IN ('recorded','superseded'))
    OR (OLD.status = 'recorded' AND NEW.status = 'superseded')) THEN
    PERFORM cashew_deny('face_verifications.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF NEW.opened_at IS DISTINCT FROM OLD.opened_at AND (OLD.opened_at IS NOT NULL OR NEW.status <> 'opened') THEN
    PERFORM cashew_deny('face_verifications.opened_at is set once, when the link is opened');
  END IF;

  -- the recording: written once, when the status becomes recorded, before the link expired
  IF OLD.recorded_at IS NULL AND NEW.recorded_at IS NOT NULL THEN
    IF NEW.status <> 'recorded' OR OLD.status NOT IN ('sent','opened') THEN PERFORM cashew_deny('face_verifications: a recording is stored by a live link only'); END IF;
    IF NEW.recorded_at > OLD.expires_at THEN PERFORM cashew_deny('face_verifications: the link had expired'); END IF;
  END IF;
  IF OLD.recorded_at IS NOT NULL THEN
    c := cashew_changed(NEW, OLD, ARRAY['recorded_at','consent_at','privacy_version','video_mime','video_size']);
    IF c IS NOT NULL THEN PERFORM cashew_deny('face_verifications.' || c || ' is frozen once the recording exists'); END IF;
  END IF;

  -- Outside the moment of the recording and an erasure, the file, its key, the timings, the browser and the address's masked form never change.
  -- An erasure (privacy request) is set once and takes the file's key with it.
  IF NEW.erased_at IS DISTINCT FROM OLD.erased_at AND OLD.erased_at IS NOT NULL THEN PERFORM cashew_deny('face_verifications.erased_at is set once'); END IF;
  erasing := OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL;
  recording := OLD.recorded_at IS NULL AND NEW.recorded_at IS NOT NULL;
  IF NOT erasing AND NOT recording AND (NEW.video_storage_key IS DISTINCT FROM OLD.video_storage_key OR NEW.video_dek_enc IS DISTINCT FROM OLD.video_dek_enc
      OR NEW.meta_json IS DISTINCT FROM OLD.meta_json OR NEW.user_agent IS DISTINCT FROM OLD.user_agent OR NEW.email_masked IS DISTINCT FROM OLD.email_masked) THEN
    PERFORM cashew_deny('face_verifications: the recording and the address can only change by an erasure');
  END IF;
  IF recording AND NEW.email_masked IS DISTINCT FROM OLD.email_masked THEN PERFORM cashew_deny('face_verifications.email_masked changes only by an erasure'); END IF;
  IF erasing AND (NEW.video_storage_key IS NOT NULL OR NEW.video_dek_enc IS NOT NULL) THEN PERFORM cashew_deny('face_verifications: an erasure destroys the file key'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_face_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER face_guard BEFORE INSERT OR UPDATE ON face_verifications FOR EACH ROW EXECUTE FUNCTION cashew_face_guard();

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE face_verifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON face_verifications;
CREATE POLICY cashew_app_access ON face_verifications FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON face_verifications FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON face_verifications FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON face_verifications TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0019_face_verification', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0020_pix_brl ──────────────────────────────────────────────────────────
-- ── BRL in every currency CHECK ────────────────────────────────────────────
DO $do$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.contype = 'c' AND n.nspname = current_schema()
       AND t.relname <> 'bank_accounts'
       AND pg_get_constraintdef(c.oid) ~ '^CHECK \(\(?currency ' AND pg_get_constraintdef(c.oid) LIKE '%''USD''%' AND pg_get_constraintdef(c.oid) LIKE '%''EUR''%'
       AND pg_get_constraintdef(c.oid) NOT LIKE '%''BRL''%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    IF r.def LIKE '%''*''%' THEN
      EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (currency IN (''*'',''USD'',''EUR'',''BRL''))', r.tbl, r.conname);
    ELSE
      EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (currency IN (''USD'',''EUR'',''BRL''))', r.tbl, r.conname);
    END IF;
  END LOOP;
END
$do$;

-- ── the new gateway and the new way to pay ─────────────────────────────────
ALTER TABLE checkout_sessions DROP CONSTRAINT IF EXISTS checkout_sessions_provider_check;
ALTER TABLE checkout_sessions ADD CONSTRAINT checkout_sessions_provider_check CHECK (provider IN ('stripe','sandbox','eaglepay','pix'));
ALTER TABLE acquirer_credentials DROP CONSTRAINT IF EXISTS acquirer_credentials_provider_check;
ALTER TABLE acquirer_credentials ADD CONSTRAINT acquirer_credentials_provider_check CHECK (provider IN ('stripe','eaglepay','pix'));
ALTER TABLE checkout_sessions DROP CONSTRAINT IF EXISTS checkout_sessions_payment_methods_check;
ALTER TABLE checkout_sessions ADD CONSTRAINT checkout_sessions_payment_methods_check CHECK (payment_methods IN ('card','mbway','card,mbway','pix'));

-- ── what staff set for BRL withdrawals (BRL is converted to USDT like EUR) ──
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS min_brl          BIGINT NOT NULL DEFAULT 10000;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS brl_usd_rate_ppm BIGINT;
ALTER TABLE payout_settings DROP CONSTRAINT IF EXISTS payout_settings_min_brl_check;
ALTER TABLE payout_settings ADD CONSTRAINT payout_settings_min_brl_check CHECK (min_brl BETWEEN 100 AND 100000000);
ALTER TABLE payout_settings DROP CONSTRAINT IF EXISTS payout_settings_brl_rate_check;
ALTER TABLE payout_settings ADD CONSTRAINT payout_settings_brl_rate_check CHECK (brl_usd_rate_ppm IS NULL OR brl_usd_rate_ppm BETWEEN 10000 AND 10000000);

-- ── Pix attempts ───────────────────────────────────────────────────────────
-- provider_ref  the payment partner's code of the payment (provider 'pix') or the simulator's reference ('sandbox', test mode only).
-- amount        in centavos: what the customer pays, what the merchant is credited (before fees). There is no tax on top.
-- copy_paste    the "copia e cola" code and qr_image the QR code (a data:image/png URI): kept only while the charge is 'pending', NULL afterwards.
-- document_hash HMAC of the payer's CPF/CNPJ (never the document): limits how often one document can ask for a code.
-- scenario      simulator only: what the test document makes happen.
-- next_check_at when the payment partner is asked next (a lost webhook never leaves a payment unbooked); NULL once nothing more is expected.
-- flag          'amount_mismatch' | 'provider_reversal' | 'refund_failed': something staff must look at.
CREATE TABLE IF NOT EXISTS pix_charges (
  id                  TEXT   PRIMARY KEY,                                  -- pxc_...
  session_id          TEXT   NOT NULL REFERENCES checkout_sessions(id) ON DELETE CASCADE,
  account_id          TEXT   NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode                TEXT   NOT NULL CHECK (mode IN ('test','live')),
  provider            TEXT   NOT NULL CHECK (provider IN ('pix','sandbox')),
  provider_ref        TEXT   NOT NULL,
  status              TEXT   NOT NULL CHECK (status IN ('pending','paid','refund_requested','refunded','med','expired')),
  failure_code        TEXT   CHECK (failure_code IS NULL OR failure_code IN ('pix_expired','pix_canceled')),
  amount              BIGINT NOT NULL CHECK (amount > 0),
  copy_paste          TEXT   CHECK (copy_paste IS NULL OR length(copy_paste) <= 2048),
  qr_image            TEXT   CHECK (qr_image IS NULL OR length(qr_image) <= 200000),
  document_hash       TEXT   NOT NULL,
  scenario            TEXT,
  expires_at          TEXT   NOT NULL,
  paid_at             TEXT,
  refund_requested_at TEXT,
  refunded_at         TEXT,
  refund_id           TEXT,                                                -- ref_...: the id the merchant was given when the refund was requested (the later event carries the same one)
  created_at          TEXT   NOT NULL,
  updated_at          TEXT   NOT NULL,
  next_check_at       TEXT,
  checks              INTEGER NOT NULL DEFAULT 0,
  flag                TEXT   CHECK (flag IS NULL OR flag IN ('amount_mismatch','provider_reversal','refund_failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pix_charges_provider_ref ON pix_charges(provider, provider_ref);
-- one waiting code per session: a second "pay" while the first code can still be paid is refused by the database itself
CREATE UNIQUE INDEX IF NOT EXISTS uq_pix_charges_open_session ON pix_charges(session_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_pix_charges_due ON pix_charges(next_check_at) WHERE status IN ('pending','refund_requested');
-- the sweeper's slow safety net for paid live charges (a refund or a MED whose postback never came)
CREATE INDEX IF NOT EXISTS idx_pix_charges_paid ON pix_charges(updated_at) WHERE status = 'paid' AND provider = 'pix';
CREATE INDEX IF NOT EXISTS idx_pix_charges_document ON pix_charges(document_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_pix_charges_session ON pix_charges(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pix_charges_acct ON pix_charges(account_id, mode, created_at DESC);

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE pix_charges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON pix_charges;
CREATE POLICY cashew_app_access ON pix_charges FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON pix_charges FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON pix_charges FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON pix_charges TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0020_pix_brl', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0021_pix_payouts ──────────────────────────────────────────────────────
-- ── payout accounts: a Pix key is one too ──────────────────────────────────
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS kind         TEXT NOT NULL DEFAULT 'wallet';
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS pix_key_type TEXT;
ALTER TABLE bank_accounts DROP CONSTRAINT IF EXISTS bank_accounts_kind_chk;
ALTER TABLE bank_accounts ADD CONSTRAINT bank_accounts_kind_chk CHECK (kind IN ('wallet','pix') AND (pix_key_type IS NULL OR pix_key_type IN ('cpf','cnpj','email','phone','random')));
ALTER TABLE bank_accounts DROP CONSTRAINT IF EXISTS bank_accounts_wallet_chk;
ALTER TABLE bank_accounts ADD CONSTRAINT bank_accounts_wallet_chk CHECK (
  deleted_at IS NOT NULL
  OR (kind = 'wallet' AND network IS NOT NULL AND address_hash IS NOT NULL AND pix_key_type IS NULL)
  OR (kind = 'pix'    AND network IS NULL     AND address_hash IS NOT NULL AND pix_key_type IS NOT NULL));
-- the same Pix key cannot be registered twice while it is active (the limit on how many is enforced by the service, under the account row's lock)
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_account_pixkey ON bank_accounts(account_id, address_hash)
  WHERE kind = 'pix' AND deleted_at IS NULL AND status IN ('in_review','approved');

ALTER TABLE payout_account_requests ADD COLUMN IF NOT EXISTS kind         TEXT NOT NULL DEFAULT 'wallet';
ALTER TABLE payout_account_requests ADD COLUMN IF NOT EXISTS pix_key_type TEXT;
ALTER TABLE payout_account_requests DROP CONSTRAINT IF EXISTS payout_account_requests_kind_chk;
ALTER TABLE payout_account_requests ADD CONSTRAINT payout_account_requests_kind_chk CHECK (
  (kind = 'wallet' AND pix_key_type IS NULL) OR (kind = 'pix' AND pix_key_type IN ('cpf','cnpj','email','phone','random')));

-- the kind and the key type of a payout account never change (a key is replaced by a NEW row), like the network and the address
CREATE OR REPLACE FUNCTION cashew_wallets_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','currency','account_holder','details_enc','label','network','address_hash','created_at','kind','pix_key_type']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('bank_accounts.' || c || ' is frozen once a wallet exists'); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'in_review' AND NEW.status IN ('approved','rejected')) THEN
    PERFORM cashew_deny('bank_accounts.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF OLD.reviewed_at IS NOT NULL AND (NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by) THEN
    PERFORM cashew_deny('bank_accounts.reviewed_* is set once');
  END IF;
  IF NEW.reviewed_at IS NOT NULL AND NEW.reviewed_at !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' THEN PERFORM cashew_deny('bank_accounts.reviewed_at must be an ISO-8601 instant'); END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN PERFORM cashew_deny('bank_accounts.deleted_at is set once'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_wallets_guard() FROM PUBLIC;

-- ── withdrawals: the Pix rail ──────────────────────────────────────────────
-- rail            'usdt' (everything that existed) or 'pix'
-- source          where a Pix withdrawal was requested: the dashboard, or the API with a key (PIX OUT)
-- pix_key_type    the kind of key it goes to; the key itself is address_enc (encrypted, AAD "payout:<id>"), never stored in the clear
-- destination_hash HMAC of the key: finds a repeated destination without decrypting anything
-- net_amount      what the RECIPIENT receives (centavos); amount (what left the balance) = net_amount + fee, fee in centavos
-- end_to_end_id   the bank's id of the Pix payment, set by staff when they complete it (one id pays one withdrawal)
-- needs_approval / approved_*  a large amount waits for a staff member's approval before it can be started or completed
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS rail             TEXT NOT NULL DEFAULT 'usdt';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS source           TEXT NOT NULL DEFAULT 'dashboard';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS pix_key_type     TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS destination_hash TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS net_amount       BIGINT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS end_to_end_id    TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS description      TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS metadata         TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS needs_approval   BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS approved_by      TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS approved_at      TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS api_key_id       TEXT;
ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_rail_chk;
ALTER TABLE payouts ADD CONSTRAINT payouts_rail_chk CHECK (rail IN ('usdt','pix') AND source IN ('dashboard','api'));
ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_pix_shape_chk;
ALTER TABLE payouts ADD CONSTRAINT payouts_pix_shape_chk CHECK (
  (rail = 'usdt' AND pix_key_type IS NULL AND destination_hash IS NULL AND net_amount IS NULL AND end_to_end_id IS NULL AND needs_approval = false
     AND approved_at IS NULL AND source = 'dashboard' AND api_key_id IS NULL AND description IS NULL AND metadata IS NULL)
  OR
  (rail = 'pix' AND currency = 'BRL' AND pix_key_type IN ('cpf','cnpj','email','phone','random') AND destination_hash IS NOT NULL
     AND network IS NULL AND usdt_amount = 0 AND net_amount > 0 AND amount = net_amount + fee
     AND (approved_at IS NULL OR needs_approval)
     AND (source = 'dashboard' OR api_key_id IS NOT NULL)));
ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_pix_text_chk;
ALTER TABLE payouts ADD CONSTRAINT payouts_pix_text_chk CHECK (
  (description IS NULL OR length(description) <= 140) AND (metadata IS NULL OR length(metadata) <= 4000)
  AND (end_to_end_id IS NULL OR end_to_end_id ~ '^[ED][0-9]{20}[A-Za-z0-9]{11}$')
  AND (approved_at IS NULL OR approved_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'));
-- one bank payment pays one withdrawal: an end-to-end id cannot be attached twice
CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_end_to_end ON payouts(end_to_end_id) WHERE end_to_end_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payouts_pix_recent ON payouts(account_id, created_at) WHERE rail = 'pix';
CREATE INDEX IF NOT EXISTS idx_payouts_pix_destination ON payouts(account_id, destination_hash, created_at) WHERE rail = 'pix';

-- The rules of a withdrawal that the application role cannot bend: what was asked for is frozen; the status only moves forward; a withdrawal that needs a
-- staff approval cannot be started or paid before it has one; the approval and the end-to-end id are set once.
CREATE OR REPLACE FUNCTION cashew_payouts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','mode','currency','amount','fee','usdt_amount','fx_rate_ppm','network','bank_account_id','destination_label','idempotency_key','request_hash','created_at','address_enc',
                                       'rail','source','pix_key_type','destination_hash','net_amount','description','metadata','needs_approval','api_key_id']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('payouts.' || c || ' is frozen once a withdrawal exists'); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending'    AND NEW.status IN ('in_transit','paid','failed','canceled'))
    OR (OLD.status = 'in_transit' AND NEW.status IN ('paid','failed'))) THEN
    PERFORM cashew_deny('payouts.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF OLD.status = 'pending' AND NEW.status IN ('in_transit','paid') AND NEW.needs_approval AND NEW.approved_at IS NULL THEN
    PERFORM cashew_deny('payouts: this withdrawal needs a staff approval before it can be sent');
  END IF;
  IF OLD.status IN ('paid','failed','canceled') AND (NEW.tx_hash IS DISTINCT FROM OLD.tx_hash OR NEW.end_to_end_id IS DISTINCT FROM OLD.end_to_end_id) THEN
    PERFORM cashew_deny('payouts.tx_hash is frozen once a withdrawal is final');
  END IF;
  IF OLD.approved_at IS NOT NULL AND (NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by IS DISTINCT FROM OLD.approved_by) THEN
    PERFORM cashew_deny('payouts.approved_* is set once');
  END IF;
  IF OLD.end_to_end_id IS NOT NULL AND NEW.end_to_end_id IS DISTINCT FROM OLD.end_to_end_id THEN
    PERFORM cashew_deny('payouts.end_to_end_id is set once');
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_payouts_guard() FROM PUBLIC;

-- ── the balance can never go below zero through a Pix debit ───────────────
-- The application checks the balance under the account row's lock; this is the second line of defence, in the database, for a bug or for any other way in.
-- It takes the SAME lock (re-entrant in the transaction that already holds it), adds up what is available at the debit's own instant, and refuses a debit
-- of a Pix withdrawal that the balance does not cover. Reserves, chargebacks and refunds are ledger entries too, so they are already part of the sum.
CREATE OR REPLACE FUNCTION cashew_pix_balance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE r text; balance bigint;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.type = 'payout' AND NEW.amount < 0 THEN
    SELECT rail INTO r FROM payouts WHERE id = NEW.ref_id;
    IF r = 'pix' THEN
      PERFORM 1 FROM accounts WHERE id = NEW.account_id FOR UPDATE;
      SELECT COALESCE(SUM(amount), 0) INTO balance FROM ledger_entries
        WHERE account_id = NEW.account_id AND mode = NEW.mode AND currency = NEW.currency AND available_on <= NEW.available_on;
      IF balance + NEW.amount < 0 THEN PERFORM cashew_deny('ledger_entries: a Pix withdrawal cannot take the available balance below zero'); END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_pix_balance_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER ledger_pix_balance_guard BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION cashew_pix_balance_guard();

-- ── the two switches of PIX OUT and the merchant's own terms ──────────────
-- pix_out_staff_enabled_*  staff allowed it for this merchant;  pix_out_enabled_*  the merchant's owner switched it on (needs the first).
-- Switching staff off clears both (the owner has to switch it on again, which starts a new cool-off).
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_out_staff_enabled_at TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_out_staff_enabled_by TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_out_enabled_at       TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_out_enabled_by       TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_fee                  BIGINT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_max_transfer         BIGINT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_max_daily            BIGINT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_max_per_hour         INTEGER;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pix_approval_threshold   BIGINT;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_pix_out_chk;
ALTER TABLE accounts ADD CONSTRAINT accounts_pix_out_chk CHECK (
  (pix_out_enabled_at IS NULL OR pix_out_staff_enabled_at IS NOT NULL)
  AND (pix_fee IS NULL OR pix_fee BETWEEN 0 AND 100000)
  AND (pix_max_transfer IS NULL OR pix_max_transfer BETWEEN 100 AND 9999999900)
  AND (pix_max_daily IS NULL OR pix_max_daily BETWEEN 100 AND 99999999000)
  AND (pix_max_per_hour IS NULL OR pix_max_per_hour BETWEEN 1 AND 1000)
  AND (pix_approval_threshold IS NULL OR pix_approval_threshold BETWEEN 100 AND 9999999900));

ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_fee                BIGINT  NOT NULL DEFAULT 300;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_min                BIGINT  NOT NULL DEFAULT 1000;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_max_transfer       BIGINT  NOT NULL DEFAULT 5000000;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_max_daily          BIGINT  NOT NULL DEFAULT 10000000;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_max_per_hour       INTEGER NOT NULL DEFAULT 10;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_approval_threshold BIGINT  NOT NULL DEFAULT 1000000;
ALTER TABLE payout_settings ADD COLUMN IF NOT EXISTS pix_out_cooloff_hours  INTEGER NOT NULL DEFAULT 24;
ALTER TABLE payout_settings DROP CONSTRAINT IF EXISTS payout_settings_pix_chk;
ALTER TABLE payout_settings ADD CONSTRAINT payout_settings_pix_chk CHECK (
  pix_fee BETWEEN 0 AND 100000 AND pix_min BETWEEN 100 AND 1000000 AND pix_max_transfer BETWEEN 100 AND 9999999900
  AND pix_max_daily BETWEEN 100 AND 99999999000 AND pix_max_per_hour BETWEEN 1 AND 1000
  AND pix_approval_threshold BETWEEN 100 AND 9999999900 AND pix_out_cooloff_hours BETWEEN 0 AND 720);

-- ── API keys: the PIX OUT capability ───────────────────────────────────────
-- Only a live secret key created WITH the capability (the owner asked for it, with a fresh authenticator code) can request a Pix withdrawal. Existing keys do not have it.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS pix_out BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_pix_out_chk;
ALTER TABLE api_keys ADD CONSTRAINT api_keys_pix_out_chk CHECK (NOT pix_out OR mode = 'live');

INSERT INTO schema_migrations (id, applied_at) VALUES ('0021_pix_payouts', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0022_face_recheck ─────────────────────────────────────────────────────
ALTER TABLE face_verifications ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'kyc';
ALTER TABLE face_verifications DROP CONSTRAINT IF EXISTS face_purpose_chk;
ALTER TABLE face_verifications ADD CONSTRAINT face_purpose_chk CHECK (purpose IN ('kyc','recheck'));

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS face_hold_at TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS face_hold_by TEXT;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_face_hold_consistent;
ALTER TABLE accounts ADD CONSTRAINT accounts_face_hold_consistent CHECK (
     (face_hold_at IS NULL AND face_hold_by IS NULL)
  OR (face_hold_at IS NOT NULL AND face_hold_by IS NOT NULL AND face_hold_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'));
CREATE INDEX IF NOT EXISTS idx_accounts_face_hold ON accounts(face_hold_at) WHERE face_hold_at IS NOT NULL;

-- One recorded verification per account AND purpose (before: per account).
DROP INDEX IF EXISTS uq_face_recorded;
CREATE UNIQUE INDEX IF NOT EXISTS uq_face_recorded ON face_verifications (account_id, purpose) WHERE status = 'recorded';

-- ── what the database itself refuses (application role only) ──────────────
CREATE OR REPLACE FUNCTION cashew_face_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE c text; a record; erasing boolean; recording boolean;
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT kyc_country, kyc_status, face_hold_at INTO a FROM accounts WHERE id = NEW.account_id;
    IF NOT FOUND OR a.kyc_country IS DISTINCT FROM 'BR' THEN PERFORM cashew_deny('face_verifications: only for Brazilian accounts'); END IF;
    IF NEW.purpose = 'kyc' AND a.kyc_status <> 'pending_review' THEN PERFORM cashew_deny('face_verifications: only while the application is under review'); END IF;
    IF NEW.purpose = 'recheck' AND (a.kyc_status <> 'approved' OR a.face_hold_at IS NULL) THEN
      PERFORM cashew_deny('face_verifications: a re-verification needs an approved account whose withdrawals are on hold');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND account_id = NEW.account_id) THEN
      PERFORM cashew_deny('face_verifications.user_id must belong to the account');
    END IF;
    IF NEW.status <> 'sent' OR NEW.opened_at IS NOT NULL OR NEW.recorded_at IS NOT NULL OR NEW.erased_at IS NOT NULL OR NEW.video_storage_key IS NOT NULL THEN
      PERFORM cashew_deny('face_verifications: a verification starts as sent, with nothing recorded');
    END IF;
    RETURN NEW;
  END IF;

  c := cashew_changed(NEW, OLD, ARRAY['id','account_id','user_id','purpose','token_hash','created_at','expires_at']);
  IF c IS NOT NULL THEN PERFORM cashew_deny('face_verifications.' || c || ' is frozen once a verification exists'); END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'sent'     AND NEW.status IN ('opened','recorded','superseded'))
    OR (OLD.status = 'opened'   AND NEW.status IN ('recorded','superseded'))
    OR (OLD.status = 'recorded' AND NEW.status = 'superseded')) THEN
    PERFORM cashew_deny('face_verifications.status cannot go from ' || OLD.status || ' to ' || NEW.status);
  END IF;
  IF NEW.opened_at IS DISTINCT FROM OLD.opened_at AND (OLD.opened_at IS NOT NULL OR NEW.status <> 'opened') THEN
    PERFORM cashew_deny('face_verifications.opened_at is set once, when the link is opened');
  END IF;

  -- the recording: written once, when the status becomes recorded, before the link expired
  IF OLD.recorded_at IS NULL AND NEW.recorded_at IS NOT NULL THEN
    IF NEW.status <> 'recorded' OR OLD.status NOT IN ('sent','opened') THEN PERFORM cashew_deny('face_verifications: a recording is stored by a live link only'); END IF;
    IF NEW.recorded_at > OLD.expires_at THEN PERFORM cashew_deny('face_verifications: the link had expired'); END IF;
  END IF;
  IF OLD.recorded_at IS NOT NULL THEN
    c := cashew_changed(NEW, OLD, ARRAY['recorded_at','consent_at','privacy_version','video_mime','video_size']);
    IF c IS NOT NULL THEN PERFORM cashew_deny('face_verifications.' || c || ' is frozen once the recording exists'); END IF;
  END IF;

  -- Outside the moment of the recording and an erasure, the file, its key, the timings, the browser and the address's masked form never change.
  -- An erasure (privacy request) is set once and takes the file's key with it.
  IF NEW.erased_at IS DISTINCT FROM OLD.erased_at AND OLD.erased_at IS NOT NULL THEN PERFORM cashew_deny('face_verifications.erased_at is set once'); END IF;
  erasing := OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL;
  recording := OLD.recorded_at IS NULL AND NEW.recorded_at IS NOT NULL;
  IF NOT erasing AND NOT recording AND (NEW.video_storage_key IS DISTINCT FROM OLD.video_storage_key OR NEW.video_dek_enc IS DISTINCT FROM OLD.video_dek_enc
      OR NEW.meta_json IS DISTINCT FROM OLD.meta_json OR NEW.user_agent IS DISTINCT FROM OLD.user_agent OR NEW.email_masked IS DISTINCT FROM OLD.email_masked) THEN
    PERFORM cashew_deny('face_verifications: the recording and the address can only change by an erasure');
  END IF;
  IF recording AND NEW.email_masked IS DISTINCT FROM OLD.email_masked THEN PERFORM cashew_deny('face_verifications.email_masked changes only by an erasure'); END IF;
  IF erasing AND (NEW.video_storage_key IS NOT NULL OR NEW.video_dek_enc IS NOT NULL) THEN PERFORM cashew_deny('face_verifications: an erasure destroys the file key'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_face_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION cashew_face_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER face_guard BEFORE INSERT OR UPDATE ON face_verifications FOR EACH ROW EXECUTE FUNCTION cashew_face_guard();

CREATE OR REPLACE FUNCTION cashew_accounts_face_hold_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.face_hold_at IS NOT NULL AND OLD.face_hold_at IS NULL AND (NEW.kyc_status <> 'approved' OR NEW.kyc_country IS DISTINCT FROM 'BR') THEN
    PERFORM cashew_deny('accounts: a face verification hold needs an approved Brazilian account');
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_accounts_face_hold_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER accounts_face_hold_guard BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION cashew_accounts_face_hold_guard();

CREATE OR REPLACE FUNCTION cashew_payouts_face_hold_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND face_hold_at IS NOT NULL) THEN
    PERFORM cashew_deny('payouts: the account is waiting for a face verification');
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_payouts_face_hold_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER payouts_face_hold_guard BEFORE INSERT ON payouts FOR EACH ROW EXECUTE FUNCTION cashew_payouts_face_hold_guard();

INSERT INTO schema_migrations (id, applied_at) VALUES ('0022_face_recheck', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0023_staff_reset ──────────────────────────────────────────────────────
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS reset_pending_at TEXT;
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_reset_pending_iso;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_reset_pending_iso CHECK (reset_pending_at IS NULL OR reset_pending_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$');

-- token_hash            sha256 (hex) of the 256-bit token in the e-mailed link; the token itself is never stored.
-- enrolment_secret_enc  the authenticator secret shown to the member at the link (AES-256-GCM, AAD "staff-reset:<id>:mfa");
--                       NULL until the link is first opened and again once the reset is completed or cancelled.
-- attempts              wrong authenticator codes at the last step: the reset link is cancelled after the limit (the member stays locked: ask for a new one).
CREATE TABLE IF NOT EXISTS staff_resets (
  id                   TEXT PRIMARY KEY,
  staff_id             TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  created_by           TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  last_sent_at         TEXT NOT NULL CHECK (last_sent_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  send_count           INTEGER NOT NULL DEFAULT 1 CHECK (send_count >= 1),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  enrolment_secret_enc TEXT,
  completed_at         TEXT CHECK (completed_at IS NULL OR completed_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  revoked_at           TEXT CHECK (revoked_at IS NULL OR revoked_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  CHECK (completed_at IS NULL OR revoked_at IS NULL)
);
-- One OPEN reset per member.
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_reset_open ON staff_resets (staff_id) WHERE completed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staff_resets_created ON staff_resets (created_at DESC, id);

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE staff_resets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON staff_resets;
CREATE POLICY cashew_app_access ON staff_resets FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON staff_resets FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON staff_resets FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_resets TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0023_staff_reset', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

-- ── 0024_push ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id            TEXT PRIMARY KEY,
  realm         TEXT NOT NULL CHECK (realm IN ('merchant', 'staff')),
  user_id       TEXT REFERENCES users(id) ON DELETE CASCADE,
  account_id    TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  staff_id      TEXT REFERENCES staff_users(id) ON DELETE CASCADE,
  endpoint_hash TEXT NOT NULL UNIQUE,
  endpoint_enc  TEXT NOT NULL,
  keys_enc      TEXT NOT NULL,
  lang          TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'pt-BR')),
  failures      INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  created_at    TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  last_ok_at    TEXT CHECK (last_ok_at IS NULL OR last_ok_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  CHECK (
    (realm = 'merchant' AND user_id IS NOT NULL AND account_id IS NOT NULL AND staff_id IS NULL)
    OR (realm = 'staff' AND staff_id IS NOT NULL AND user_id IS NULL AND account_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_account ON push_subscriptions (account_id) WHERE realm = 'merchant';
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_staff ON push_subscriptions (staff_id, created_at);

-- payment_id  the sale (a session id): one announcement per sale, whatever happens twice.
-- delivered   JSON array of the subscription ids that already accepted it: a retry never tells the same phone twice.
-- next_at     when it is due (a failed attempt is tried again a little later); sent_at is set when it is done or given up.
CREATE TABLE IF NOT EXISTS push_outbox (
  payment_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  currency   TEXT NOT NULL CHECK (currency IN ('USD', 'EUR', 'BRL')),
  amount     BIGINT NOT NULL CHECK (amount > 0),
  attempts   INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  delivered  TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL CHECK (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  next_at    TEXT NOT NULL CHECK (next_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  sent_at    TEXT CHECK (sent_at IS NULL OR sent_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')
);
CREATE INDEX IF NOT EXISTS idx_push_outbox_due ON push_outbox (next_at) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_push_outbox_sent ON push_outbox (sent_at) WHERE sent_at IS NOT NULL;

-- ── Row Level Security + privileges (same model as every other table) ─────
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashew_app_access ON push_subscriptions;
CREATE POLICY cashew_app_access ON push_subscriptions FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS cashew_app_access ON push_outbox;
CREATE POLICY cashew_app_access ON push_outbox FOR ALL TO cashew_app USING (true) WITH CHECK (true);
DO $do$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON push_subscriptions FROM %I', r);
      EXECUTE format('REVOKE ALL ON push_outbox FROM %I', r);
    END IF;
  END LOOP;
END
$do$;
REVOKE ALL ON push_subscriptions FROM PUBLIC;
REVOKE ALL ON push_outbox FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscriptions TO cashew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON push_outbox TO cashew_app;

INSERT INTO schema_migrations (id, applied_at) VALUES ('0024_push', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;

COMMIT;
