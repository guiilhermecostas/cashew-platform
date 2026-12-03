/**
 * Resetting a staff member's sign-in from the console (ADR-0041): somebody lost their password or their authenticator, and a member with `staff:manage`
 * starts a reset for them. Nothing secret passes through the person who starts it: the member gets a single-use link by e-mail, chooses a new password and
 * enrols a NEW authenticator.
 *
 *  - staff_users.reset_pending_at: set = the member's current password and authenticator no longer sign anyone in, until the reset is completed or cancelled
 *    (a lost phone must stop working the moment the reset is asked for). NULL = nothing pending.
 *  - staff_resets: one row per reset. Same shape as an invitation (ADR-0023): only the SHA-256 of the 256-bit token is stored; the authenticator secret
 *    enrolled at the link is generated on the server and kept ENCRYPTED until the reset ends (AES-256-GCM, AAD "staff-reset:<id>:mfa"). At most ONE open
 *    reset per member. A completed or cancelled row is history; the table is cleaned up after a retention period.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). */
export const STAFF_RESET_GRANTS: Record<string, string> = {
  staff_resets: 'SELECT, INSERT, UPDATE, DELETE',
};
const tables = Object.keys(STAFF_RESET_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0023 = /* sql */ `
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS reset_pending_at TEXT;
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_reset_pending_iso;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_reset_pending_iso CHECK (reset_pending_at IS NULL OR reset_pending_at ~ ${ISO});

-- token_hash            sha256 (hex) of the 256-bit token in the e-mailed link; the token itself is never stored.
-- enrolment_secret_enc  the authenticator secret shown to the member at the link (AES-256-GCM, AAD "staff-reset:<id>:mfa");
--                       NULL until the link is first opened and again once the reset is completed or cancelled.
-- attempts              wrong authenticator codes at the last step: the reset link is cancelled after the limit (the member stays locked: ask for a new one).
CREATE TABLE IF NOT EXISTS staff_resets (
  id                   TEXT PRIMARY KEY,
  staff_id             TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at ~ ${ISO}),
  created_by           TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL CHECK (created_at ~ ${ISO}),
  last_sent_at         TEXT NOT NULL CHECK (last_sent_at ~ ${ISO}),
  send_count           INTEGER NOT NULL DEFAULT 1 CHECK (send_count >= 1),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  enrolment_secret_enc TEXT,
  completed_at         TEXT CHECK (completed_at IS NULL OR completed_at ~ ${ISO}),
  revoked_at           TEXT CHECK (revoked_at IS NULL OR revoked_at ~ ${ISO}),
  CHECK (completed_at IS NULL OR revoked_at IS NULL)
);
-- One OPEN reset per member.
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_reset_open ON staff_resets (staff_id) WHERE completed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staff_resets_created ON staff_resets (created_at DESC, id);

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
${tables.map((t) => `GRANT ${STAFF_RESET_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
