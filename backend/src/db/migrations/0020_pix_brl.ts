/**
 * Pix (Brazil) and the Brazilian real - ADR-0032.
 *
 *  - BRL becomes a currency: every `currency` CHECK learns it (payments, ledger, balances, payouts, fee rules, chargebacks, reserves…). The
 *    constraints are found by what they say (a CHECK on a `currency` column that names USD and EUR), so the migration does not depend on how
 *    each one was named; bank accounts keep their own list (a payout destination is a USDT wallet).
 *  - `pix_charges`: one row per Pix attempt of a checkout session (the customer is given a code and pays in their bank app). It holds the amount, the
 *    state, the code while the charge waits, and when the next check against the payment partner is due. It never holds the payer's name, CPF/CNPJ or
 *    e-mail (they go to the partner and nowhere else), only a keyed hash of the document (to limit how often one document can ask for a code).
 *  - `checkout_sessions.payment_methods` and the provider lists accept `pix`.
 *  - `payout_settings` gets the BRL minimum and the BRL → USD rate staff set (a withdrawal is in USDT, so BRL is converted like EUR).
 *
 * Same conventions as the other migrations: idempotent statements, TEXT ISO-8601 timestamps, Row Level Security with a policy for the application
 * role only, and no privilege for the Data API roles.
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). Rows are never deleted by the application. */
export const PIX_GRANTS: Record<string, string> = {
  pix_charges: 'SELECT, INSERT, UPDATE',
};
const tables = Object.keys(PIX_GRANTS);

export const m0020 = /* sql */ `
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
       AND pg_get_constraintdef(c.oid) ~ '^CHECK \\(\\(?currency ' AND pg_get_constraintdef(c.oid) LIKE '%''USD''%' AND pg_get_constraintdef(c.oid) LIKE '%''EUR''%'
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
${tables.map((t) => `GRANT ${PIX_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
