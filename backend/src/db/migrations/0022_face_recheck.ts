/**
 * Face verification of an account that is ALREADY approved (ADR-0036). Staff can ask for a new recording; from that moment the account's money cannot LEAVE
 * (withdrawals, Pix withdrawals, PIX OUT, changes of payout accounts) until the person has recorded the video from the link in their e-mail, or staff cancel.
 *
 *  - accounts.face_hold_at / face_hold_by: set = the hold is on (when, and the staff member's id); both NULL = no hold. They change together (CHECK). A hold
 *    can only be put on an approved Brazilian account (trigger). The hold's reason is the audit trail, not a column.
 *  - face_verifications.purpose: 'kyc' (the application, ADR-0031: unchanged) or 'recheck' (this). Frozen once the row exists. One live link per account
 *    stays (uq_face_live), and now one RECORDED row per account AND purpose: the application's recording is history that a re-verification never replaces.
 *  - cashew_face_guard(): the insert rule now also allows a 'recheck' row for an approved account that has the hold on.
 *  - payouts: no new withdrawal row can be inserted for an account with the hold on, whatever code path got there (second line of defence in the database;
 *    the application refuses first, with a clear message). Moving an EXISTING withdrawal forward is the staff desk's business and is checked in the application.
 *
 * Idempotent like the other migrations. No new table, so no new grant.
 */
const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0022 = /* sql */ `
ALTER TABLE face_verifications ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'kyc';
ALTER TABLE face_verifications DROP CONSTRAINT IF EXISTS face_purpose_chk;
ALTER TABLE face_verifications ADD CONSTRAINT face_purpose_chk CHECK (purpose IN ('kyc','recheck'));

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS face_hold_at TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS face_hold_by TEXT;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_face_hold_consistent;
ALTER TABLE accounts ADD CONSTRAINT accounts_face_hold_consistent CHECK (
     (face_hold_at IS NULL AND face_hold_by IS NULL)
  OR (face_hold_at IS NOT NULL AND face_hold_by IS NOT NULL AND face_hold_at ~ ${ISO}));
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
`;
