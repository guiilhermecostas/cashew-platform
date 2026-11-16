/**
 * Teams on a merchant account, and their invitations (ADR-0026).
 *
 *  - users.team_role: `owner` (the person who opened the account; exactly one per account, enforced by a unique index), `admin` (full access) or
 *    `member` (exactly `team_permissions`). Every user that exists today IS an owner (the default). Should an account somehow hold several users, the first
 *    stays the owner and the others become `admin`, which is what they could do until now.
 *  - users.team_permissions: a JSON array of permission names, the source of truth for a `member`. For `admin` it is informational (the code reads `admin`
 *    as "every permission of the catalogue", so a permission added later never leaves a full-access member short of it).
 *  - users.disabled_at: a removed member. The row stays (the audit trail and the payments keep naming them), they cannot sign in, their sessions end.
 *    The same address can be invited again to the same account (it re-activates the row); it can never move to another account.
 *  - team_invites: one row per invitation. Only the SHA-256 of the 256-bit token is stored (the token exists in the e-mailed link and nowhere else); the
 *    authenticator secret the invitee enrols is generated server-side and kept ENCRYPTED until the invitation is accepted, then cleared.
 *  - A guard trigger (application role only, like the other guards) makes the DATABASE refuse what the rules forbid even if the application were
 *    subverted: an owner never stops being the owner, nobody else becomes one, the owner is never disabled, and a user never changes account.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). Invitations are cleaned up after a retention period. */
export const TEAM_GRANTS: Record<string, string> = {
  team_invites: 'SELECT, INSERT, UPDATE, DELETE',
};
const tables = Object.keys(TEAM_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0015 = /* sql */ `
-- ── who is who on an account ──────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS team_role TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE users ADD COLUMN IF NOT EXISTS team_permissions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by TEXT;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_team_role_check;
ALTER TABLE users ADD CONSTRAINT users_team_role_check CHECK (team_role IN ('owner','admin','member'));
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_team_permissions_json;
ALTER TABLE users ADD CONSTRAINT users_team_permissions_json CHECK (team_permissions LIKE '[%]');
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_disabled_at_iso;
ALTER TABLE users ADD CONSTRAINT users_disabled_at_iso CHECK (disabled_at IS NULL OR disabled_at ~ ${ISO});

-- An account that already holds several users keeps the first as its owner; the others keep full access as admins (what they could do so far).
UPDATE users u SET team_role = 'admin'
 WHERE u.team_role = 'owner'
   AND EXISTS (SELECT 1 FROM users o WHERE o.account_id = u.account_id AND o.team_role = 'owner' AND (o.created_at, o.id) < (u.created_at, u.id));

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_one_owner ON users (account_id) WHERE team_role = 'owner';

-- ── invitations ───────────────────────────────────────────────────────────
-- token_hash            sha256 (hex) of the 256-bit token in the e-mailed link; the token itself is never stored.
-- enrolment_secret_enc  the authenticator secret shown to the invitee at the start of the acceptance (AES-256-GCM, AAD "team-invite:<id>:mfa");
--                       NULL until the link is first opened and again once the invitation is accepted or revoked.
-- attempts              wrong authenticator codes at the acceptance step: the invitation is cancelled after the limit.
CREATE TABLE IF NOT EXISTS team_invites (
  id                   TEXT PRIMARY KEY,
  account_id           TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email                TEXT NOT NULL,
  permissions          TEXT NOT NULL CHECK (permissions LIKE '[%]'),
  role                 TEXT NOT NULL CHECK (role IN ('admin','member')),
  token_hash           TEXT NOT NULL UNIQUE,
  expires_at           TEXT NOT NULL CHECK (expires_at ~ ${ISO}),
  created_by           TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL CHECK (created_at ~ ${ISO}),
  last_sent_at         TEXT NOT NULL CHECK (last_sent_at ~ ${ISO}),
  send_count           INTEGER NOT NULL DEFAULT 1 CHECK (send_count >= 1),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  enrolment_secret_enc TEXT,
  accepted_at          TEXT CHECK (accepted_at IS NULL OR accepted_at ~ ${ISO}),
  accepted_user_id     TEXT REFERENCES users(id) ON DELETE RESTRICT,
  revoked_at           TEXT CHECK (revoked_at IS NULL OR revoked_at ~ ${ISO})
);
-- One OPEN invitation per address PER ACCOUNT (an expired one is revoked when a new one is created). Per account, so that one account's
-- invitations never tell another account anything about an address.
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_invite_open_email ON team_invites (account_id, lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_team_invites_account ON team_invites (account_id, created_at DESC, id);

-- ── what the database itself refuses (application role only) ──────────────
CREATE OR REPLACE FUNCTION cashew_users_team_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF current_user <> 'cashew_app' THEN RETURN NEW; END IF;
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN PERFORM cashew_deny('users.account_id is frozen: a person never moves to another account'); END IF;
  IF NEW.team_role IS DISTINCT FROM OLD.team_role AND (OLD.team_role = 'owner' OR NEW.team_role = 'owner') THEN
    PERFORM cashew_deny('users.team_role: an owner stays the owner and nobody else becomes one');
  END IF;
  IF OLD.team_role = 'owner' AND NEW.disabled_at IS NOT NULL THEN PERFORM cashew_deny('users.disabled_at: the owner of an account cannot be disabled'); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cashew_users_team_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER users_team_guard BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION cashew_users_team_guard();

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
${tables.map((t) => `GRANT ${TEAM_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
