/**
 * Pix withdrawals and PIX OUT (ADR-0034).
 *
 *  - `bank_accounts` (payout accounts) can now be a Pix KEY: `kind` ('wallet' | 'pix') and `pix_key_type`. A key goes through the same review as a wallet (the
 *    row, the statuses and the guards are the same); `address_hash` holds the keyed hash of the key, so the same key cannot be saved twice.
 *  - `payouts` get a RAIL ('usdt' | 'pix'). A Pix withdrawal is BRL, has no exchange rate, debits `amount = net_amount + fee` (the recipient gets `net_amount`),
 *    is paid by staff with the bank's end-to-end id, and may need a staff approval first (`needs_approval`, `approved_at`). The database enforces the shape of
 *    each rail, the approval, and that a Pix debit never takes the available balance below zero (a trigger of its own, under the account row's lock).
 *  - `accounts`: the two PIX OUT switches (staff, then the merchant's owner) and the merchant's own terms for the Pix rail. `payout_settings`: the platform's.
 *  - `api_keys.pix_out`: a live secret key carries the capability only when the owner asked for it when creating it.
 *
 * Same conventions as the other migrations: idempotent statements, TEXT ISO-8601 timestamps, nothing is deleted. No table is added, so the privileges of
 * the application role are unchanged.
 */
const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0021 = /* sql */ `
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
  IF NEW.reviewed_at IS NOT NULL AND NEW.reviewed_at !~ ${ISO} THEN PERFORM cashew_deny('bank_accounts.reviewed_at must be an ISO-8601 instant'); END IF;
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
  AND (approved_at IS NULL OR approved_at ~ ${ISO}));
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
`;
