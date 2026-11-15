/**
 * Staff access as data, and invitations (ADR-0023).
 *
 *  - staff_users.permissions: the member's permissions (a JSON array of permission names), the source of truth. `role` stays, as a LABEL derived from the
 *    permissions (`admin` = every permission, `support` / `reviewer` = exactly that preset, `custom` = anything else): the CHECK is widened to allow
 *    `custom`. A member created before this migration keeps EXACTLY what their role gave them (backfilled below from the lists the role had at the time).
 *    For `admin` the stored list is informational: the code reads `admin` as "every permission of the catalogue", so a permission added later never leaves
 *    a full-access member short of it.
 *  - staff_invites: one row per invitation. Only the SHA-256 of the 256-bit token is stored (the token exists in the e-mailed link and nowhere else); the
 *    authenticator secret the invitee enrols is generated server-side and kept ENCRYPTED until the invitation is accepted, then cleared.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). Invitations are cleaned up after a retention period. */
export const STAFF_INVITE_GRANTS: Record<string, string> = {
  staff_invites: 'SELECT, INSERT, UPDATE, DELETE',
};
const tables = Object.keys(STAFF_INVITE_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

// The permission lists a role had when this migration was written (frozen on purpose: a migration never follows later changes of the code).
const SUPPORT = ['merchants:read', 'payments:read', 'payout_accounts:read', 'fees:read', 'payouts:read'];
const REVIEWER = [
  'merchants:read',
  'payments:read',
  'payout_accounts:read',
  'kyc:review',
  'payout_accounts:review',
  'fees:read',
  'merchants:block',
  'payouts:read',
  'payouts:process',
];
const ADMIN = [
  'merchants:read',
  'payments:read',
  'payout_accounts:read',
  'kyc:review',
  'payout_accounts:review',
  'audit:read',
  'staff:manage',
  'fees:read',
  'fees:manage',
  'merchants:block',
  'payouts:read',
  'payouts:process',
  'payout_settings:manage',
  'acquirer:read',
  'acquirer:manage',
  'notifications:manage',
  'marketing:manage',
];
const json = (v: string[]) => JSON.stringify(v).replace(/'/g, "''");

export const m0014 = /* sql */ `
-- ── permissions as data ───────────────────────────────────────────────────
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_permissions_json;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_permissions_json CHECK (permissions LIKE '[%]');

ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_check CHECK (role IN ('support','reviewer','admin','custom'));

-- Only members that have not been given a list yet (the default) are backfilled, so running this again never overwrites a real choice.
UPDATE staff_users SET permissions = '${json(SUPPORT)}'  WHERE permissions = '[]' AND role = 'support';
UPDATE staff_users SET permissions = '${json(REVIEWER)}' WHERE permissions = '[]' AND role = 'reviewer';
UPDATE staff_users SET permissions = '${json(ADMIN)}'    WHERE permissions = '[]' AND role = 'admin';

-- ── invitations ───────────────────────────────────────────────────────────
-- token_hash         sha256 (hex) of the 256-bit token in the e-mailed link; the token itself is never stored.
-- enrolment_secret_enc  the authenticator secret shown to the invitee at the start of the acceptance (AES-256-GCM, AAD "staff-invite:<id>:mfa");
--                    NULL until the link is first opened and again once the invitation is accepted or revoked.
-- attempts           wrong authenticator codes at the acceptance step: the invitation is cancelled after the limit.
CREATE TABLE IF NOT EXISTS staff_invites (
  id                   TEXT PRIMARY KEY,
  email                TEXT NOT NULL,
  permissions          TEXT NOT NULL CHECK (permissions LIKE '[%]'),
  role                 TEXT NOT NULL CHECK (role IN ('support','reviewer','admin','custom')),
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at ~ ${ISO}),
  created_by           TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL CHECK (created_at ~ ${ISO}),
  last_sent_at         TEXT NOT NULL CHECK (last_sent_at ~ ${ISO}),
  send_count           INTEGER NOT NULL DEFAULT 1 CHECK (send_count >= 1),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  enrolment_secret_enc TEXT,
  accepted_at          TEXT CHECK (accepted_at IS NULL OR accepted_at ~ ${ISO}),
  accepted_staff_id    TEXT REFERENCES staff_users(id) ON DELETE RESTRICT,
  revoked_at           TEXT CHECK (revoked_at IS NULL OR revoked_at ~ ${ISO})
);
-- One OPEN invitation per address (an expired one is revoked when a new one is created).
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_invite_open_email ON staff_invites (lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staff_invites_created ON staff_invites (created_at DESC, id);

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
${tables.map((t) => `GRANT ${STAFF_INVITE_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
