/**
 * USDT payouts (ADR-0017). Withdrawals are paid in USDT to a wallet (network + address) the merchant registers, so:
 *
 *  - `bank_accounts` now holds PAYOUT ACCOUNTS = wallets. The table keeps its historical name (renaming it would touch every query in flight);
 *    `account_holder` holds the wallet's NAME, `details_enc` the encrypted address, `label` the masked address. The bank-shaped rows that existed
 *    before (routing/IBAN) are RETIRED, not deleted: soft-deleted, so payouts that point at them keep their history.
 *  - `payouts` get the network, the encrypted destination snapshot, the flat fee, the USDT amount and the exchange rate, all frozen when the
 *    withdrawal is requested, plus the transaction hash and who moved it. `canceled` joins the statuses. Live withdrawals are moved by staff.
 *  - `payout_settings` is ONE row: the platform's default fee, the minimum and the EUR→USD rate. `accounts.payout_fee_usd` is a merchant's own fee.
 *
 * Idempotent like the other migrations (re-running changes nothing). New table: Row Level Security with a policy for the application role only.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). */
export const USDT_GRANTS: Record<string, string> = {
  payout_settings: 'SELECT, INSERT, UPDATE',
};

const tables = Object.keys(USDT_GRANTS);
const NOW_ISO = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export const m0005 = /* sql */ `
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
UPDATE bank_accounts SET deleted_at = ${NOW_ISO} WHERE network IS NULL AND deleted_at IS NULL;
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
${tables.map((t) => `GRANT ${USDT_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
