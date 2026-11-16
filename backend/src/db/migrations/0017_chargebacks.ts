/**
 * Chargebacks (ADR-0029).
 *
 *  - chargebacks: one row per disputed payment (UNIQUE payment_id). The payment keeps its status; the dispute is its own record with its own life:
 *    needs_response → under_review (the merchant answered) → won | lost (staff record the provider's decision). The merchant's answer lives on the row
 *    (`response_kind` contest | accept, `response_text`, who and when); the history of what happened is in chargeback_events.
 *  - chargeback_events: the append-only history (SELECT and INSERT only for the application role). `visibility` says whether the merchant may read an
 *    entry (`merchant`) or only staff (`staff`: internal notes).
 *  - ledger_entries gets two types: `chargeback` (a debit of exactly the disputed amount, when it opens) and `chargeback_reversal` (the same amount
 *    credited back, only when it was WON). The ledger guard of migration 0011 is extended: such an entry needs a chargeback of the same account, mode
 *    and currency, with the exact amount, one of each per chargeback, and a reversal only for a won one. A balance may go below zero (the money was
 *    already withdrawn): it simply blocks withdrawals until it is positive again, as a refund does.
 *  - A guard trigger (application role only, like the other guards) makes the DATABASE refuse what the rules forbid even if the application were
 *    subverted: a chargeback must belong to a succeeded or refunded payment of the same account, mode and currency and cannot exceed its amount; its
 *    identity, amount, reason and deadline never change; the status moves only along the graph; an answer is set once per kind and frozen once resolved.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). */
export const CHARGEBACK_GRANTS: Record<string, string> = {
  chargebacks: 'SELECT, INSERT, UPDATE',
  chargeback_events: 'SELECT, INSERT', // append-only
};
const tables = Object.keys(CHARGEBACK_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0017 = /* sql */ `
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
  opened_at     TEXT NOT NULL CHECK (opened_at ~ ${ISO}),
  respond_by    TEXT NOT NULL CHECK (respond_by ~ ${ISO}),
  response_kind TEXT CHECK (response_kind IN ('contest','accept')),
  response_text TEXT CHECK (response_text IS NULL OR length(response_text) <= 4000),
  responded_at  TEXT CHECK (responded_at IS NULL OR responded_at ~ ${ISO}),
  responded_by  TEXT REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at   TEXT CHECK (resolved_at IS NULL OR resolved_at ~ ${ISO}),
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
  at            TEXT NOT NULL CHECK (at ~ ${ISO}),
  type          TEXT NOT NULL CHECK (type IN ('opened','responded','response_updated','status_changed','funds_debited','funds_returned','note')),
  visibility    TEXT NOT NULL CHECK (visibility IN ('merchant','staff')),
  actor_kind    TEXT NOT NULL CHECK (actor_kind IN ('system','merchant','staff')),
  actor_id      TEXT,
  data          TEXT NOT NULL DEFAULT '{}' CHECK (data LIKE '{%}' AND length(data) <= 4000),
  note          TEXT CHECK (note IS NULL OR length(note) <= 2000)      -- a staff note (visibility = staff) or the note that came with a decision
);
CREATE INDEX IF NOT EXISTS idx_chargeback_events_cb ON chargeback_events (chargeback_id, seq);
-- The sequence behind \`seq\` is not for the Data API roles (an identity column needs no privilege on its sequence to be filled). Revoked here, as migration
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
${tables.map((t) => `GRANT ${CHARGEBACK_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
