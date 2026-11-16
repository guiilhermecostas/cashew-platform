/**
 * Rolling reserve, "retenção por venda" (ADR-0030).
 *
 *  - accounts.reserve_bps (default 0: nobody has a reserve until staff set one), reserve_hold_days (default and maximum 90: the Terms say "up to 90 days"),
 *    and a PERMANENT lock (reserve_locked_at / _by / _reason) that staff set when fraud is found: a trigger makes it irreversible for the application role,
 *    and the ledger guard refuses any release for a locked merchant.
 *  - reserves: one row per sale that had a reserve (UNIQUE payment_id): the amount held, the percentage and hold days of that moment (frozen), the sale
 *    time and the release date, and `released` (what has been given back so far). A trigger makes `released` equal to the sum of the ledger's
 *    `reserve_release` entries of the reserve, so the row and the ledger can never disagree.
 *  - reserve_events: the append-only history (what was held, every release and why: on schedule, by staff, to cover a lost chargeback, the sale refunded).
 *  - ledger_entries gets two types: `reserve` (a debit of exactly the amount held, dated like the sale's own entries, so it never counts as available) and
 *    `reserve_release` (a credit, any number per reserve, never more than was held in total, never for a locked merchant). The ledger guard of 0011/0017 is
 *    extended; the signs are checked.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). */
export const RESERVE_GRANTS: Record<string, string> = {
  reserves: 'SELECT, INSERT, UPDATE',
  reserve_events: 'SELECT, INSERT', // append-only
};
const tables = Object.keys(RESERVE_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0018 = /* sql */ `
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
  OR (reserve_locked_at IS NOT NULL AND reserve_locked_by IS NOT NULL AND reserve_locked_at ~ ${ISO} AND length(reserve_lock_reason) BETWEEN 1 AND 1000));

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
  created_at  TEXT NOT NULL CHECK (created_at ~ ${ISO}),                      -- the moment of the sale
  release_on  TEXT NOT NULL CHECK (release_on ~ ${ISO}),
  released    BIGINT NOT NULL DEFAULT 0,
  released_at TEXT CHECK (released_at IS NULL OR released_at ~ ${ISO}),       -- the last release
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
  at            TEXT NOT NULL CHECK (at ~ ${ISO}),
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
${tables.map((t) => `GRANT ${RESERVE_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
