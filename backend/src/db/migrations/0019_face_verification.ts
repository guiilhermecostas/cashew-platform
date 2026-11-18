/**
 * Face verification of Brazilian accounts (ADR-0031): after the KYC application is submitted, the e-mail address of the person who submitted it gets a
 * message with a link that works for 5 minutes and opens a page that records a short guided video. Staff watch it next to the documents.
 *
 *  - face_verifications: ONE ROW PER E-MAIL (one link = one row = at most one recording). Only the SHA-256 of the link's token is stored, never the token.
 *    The recording is an encrypted file on the upload disk (envelope encryption, like the identity documents: `video_dek_enc` is the wrapped data key).
 *    The address is kept in masked form only (what screens show: `a•••@example.com`), never in the clear.
 *  - Status machine, enforced by a trigger for the application role: sent -> opened -> recorded, any live row -> superseded (a newer e-mail, a rejection),
 *    recorded -> superseded (a new submission after a rejection). Nothing leaves `superseded`. "Expired" is not a status: it is `expires_at` in the past.
 *  - The row's identity (account, user, token, creation and expiry) is frozen; so is the recording once it exists. The only change to a recording
 *    is its ERASURE (privacy request: `erased_at`, the wrapped key destroyed), which is why `cashew_app` has no DELETE on the table.
 *  - One live link and one recording per account at a time (partial unique indexes), so the "latest verification" is never ambiguous.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). No DELETE: the history stays. */
export const FACE_GRANTS: Record<string, string> = {
  face_verifications: 'SELECT, INSERT, UPDATE',
};
const tables = Object.keys(FACE_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0019 = /* sql */ `
CREATE TABLE IF NOT EXISTS face_verifications (
  id                TEXT PRIMARY KEY,                                      -- fv_...
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT, -- the person whose address got the e-mail (who submitted the application)
  email_masked      TEXT NOT NULL CHECK (length(email_masked) BETWEEN 4 AND 330),
  token_hash        TEXT NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),   -- SHA-256 of the link's token (256 random bits): the token is never stored
  status            TEXT NOT NULL CHECK (status IN ('sent','opened','recorded','superseded')),
  created_at        TEXT NOT NULL CHECK (created_at ~ ${ISO}),             -- when the e-mail was sent
  expires_at        TEXT NOT NULL CHECK (expires_at ~ ${ISO}),             -- created_at + 5 minutes
  opened_at         TEXT CHECK (opened_at IS NULL OR opened_at ~ ${ISO}),
  recorded_at       TEXT CHECK (recorded_at IS NULL OR recorded_at ~ ${ISO}),
  consent_at        TEXT CHECK (consent_at IS NULL OR consent_at ~ ${ISO}),
  privacy_version   TEXT CHECK (privacy_version IS NULL OR length(privacy_version) BETWEEN 1 AND 40),
  video_mime        TEXT CHECK (video_mime IS NULL OR video_mime IN ('video/webm','video/mp4')),
  video_size        BIGINT CHECK (video_size IS NULL OR video_size BETWEEN 1 AND 20971520),
  video_storage_key TEXT CHECK (video_storage_key IS NULL OR video_storage_key ~ '^[A-Za-z0-9_-]{20,64}\\.enc$'),
  video_dek_enc     TEXT,                                                  -- the file's data key, wrapped under the key ring
  meta_json         TEXT CHECK (meta_json IS NULL OR (meta_json LIKE '{%}' AND length(meta_json) <= 1000)), -- the timings of the steps
  user_agent        TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 200),
  erased_at         TEXT CHECK (erased_at IS NULL OR erased_at ~ ${ISO}),  -- a privacy request destroyed the recording (the row stays as history)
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
${tables.map((t) => `GRANT ${FACE_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
