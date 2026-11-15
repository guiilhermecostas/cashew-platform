/**
 * Database-enforced integrity (ADR-0024). Until now the rules about money lived only in the application: if the application role (`cashew_app`) ever
 * leaked (SQL injection, stolen credentials) the database would have let it rewrite a withdrawal, mint ledger credits or approve its own wallet.
 * This migration makes the DATABASE refuse that, for the application role only (`current_user = 'cashew_app'`: the owner / maintenance role keeps
 * the ability to migrate and to re-encrypt data, and every such change is a deliberate operator action outside the web server).
 *
 *  1. Frozen columns: a withdrawal's snapshot (amount, fee, USDT amount, rate, network, destination, address) and a payment's amounts never change; a
 *     succeeded payment's fee and fee snapshot never change; a wallet's address and owner never change. Status graphs are enforced.
 *  2. The ledger: type/sign CHECKs and an amount bound; the application role cannot write `adjustment`; a `payment`/`fee` credit needs a succeeded payment
 *     of the same account, mode, currency and amount; a `refund` needs a succeeded/refunded payment and cannot exceed it; a `payout` entry needs its
 *     withdrawal (a credit-back only for a failed/canceled one); one entry per payment, per fee and per direction of a withdrawal.
 *  3. Foreign keys from `accounts` to money tables are RESTRICT: deleting an account can never cascade through the financial records.
 *  4. Timestamps that drive security decisions must be well-formed ISO-8601 instants (CHECK), and the code fails closed on anything else.
 *  5. Data API roles: no USAGE on the schema for `anon` / `authenticated`, and functions created later are not executable by PUBLIC / anon /
 *     authenticated. `service_role` is deliberately NOT touched: the Supabase project may host other tools that use it.
 *
 * Idempotent like every migration here (OR REPLACE, IF NOT EXISTS, constraint existence checks).
 */
const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

/** [table, column, nullable]: the TEXT timestamps that decide sessions, locks, challenges and expiries. */
const TIMESTAMPS: [string, string, boolean][] = [
  ['sessions', 'expires_at', false],
  ['sessions', 'last_seen_at', false],
  ['sessions', 'created_at', false],
  ['sessions', 'reauth_at', true],
  ['sessions', 'revoked_at', true],
  ['staff_sessions', 'expires_at', false],
  ['staff_sessions', 'last_seen_at', false],
  ['staff_sessions', 'created_at', false],
  ['staff_sessions', 'step_up_at', true],
  ['staff_sessions', 'revoked_at', true],
  ['login_attempts', 'window_start', false],
  ['login_attempts', 'locked_until', true],
  ['email_tokens', 'expires_at', false],
  ['login_challenges', 'expires_at', false],
  ['staff_login_challenges', 'expires_at', false],
  ['pending_registrations', 'expires_at', false],
  ['payout_account_requests', 'expires_at', false],
];

export const m0011 = /* sql */ `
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
  IF NEW.reviewed_at IS NOT NULL AND NEW.reviewed_at !~ ${ISO} THEN PERFORM cashew_deny('bank_accounts.reviewed_at must be an ISO-8601 instant'); END IF;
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
  FOR r IN SELECT * FROM (VALUES ${TIMESTAMPS.map(([t, c, n]) => `('${t}', '${c}', ${n})`).join(', ')}) AS v(tbl, col, nullable) LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || r.tbl)::regclass AND conname = 'iso_' || r.col) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID', r.tbl, 'iso_' || r.col,
        CASE WHEN r.nullable THEN format('%I IS NULL OR %I ~ ${ISO.replace(/'/g, "''")}', r.col, r.col)
             ELSE format('%I ~ ${ISO.replace(/'/g, "''")}', r.col) END);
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
`;
