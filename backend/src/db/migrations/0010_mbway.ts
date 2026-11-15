/**
 * MB WAY (Portugal, EUR) - ADR-0022.
 *
 *  - `mbway_charges`: one row per MB WAY attempt of a checkout session (the customer is asked in their MB WAY app and has a few minutes to approve).
 *    It holds the money maths (base amount, the VAT added on top, what the customer pays), the state, and when the next check against the payment
 *    partner is due. It never holds the customer's NIF or name, and the phone only masked plus a keyed hash (for the per-phone rate limit).
 *  - `checkout_sessions.payment_methods`: which ways the link offers ('card', 'mbway' or both).
 *  - `payments.vat_amount` / `customer_total`: for an MB WAY payment, the VAT the customer paid on top of `amount` and the total they paid
 *    (0 / NULL for every other payment). `amount` stays the BASE amount: it is what the merchant is credited and what the fee is calculated on.
 *  - the provider lists accept the new gateway `eaglepay` (the payment partner behind MB WAY; test mode uses the built-in simulator, provider `sandbox`).
 *
 * Same conventions as the other migrations: idempotent statements, TEXT ISO-8601 timestamps, Row Level Security with a policy for the application
 * role only, and no privilege for the Data API roles.
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). Rows are never deleted by the application. */
export const MBWAY_GRANTS: Record<string, string> = {
  mbway_charges: 'SELECT, INSERT, UPDATE',
};
const tables = Object.keys(MBWAY_GRANTS);

export const m0010 = /* sql */ `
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
${tables.map((t) => `GRANT ${MBWAY_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
