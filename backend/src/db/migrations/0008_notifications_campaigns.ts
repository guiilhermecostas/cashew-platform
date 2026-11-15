/**
 * In-app notifications (ADR-0020) and e-mail campaigns (ADR-0021).
 *
 *  - notifications / notification_recipients: a notification is composed once and FANNED OUT at send time into one row per account (the audience
 *    is resolved then, never later), so who received it is a fact, not a query that changes with the data. Rows are read-state per account.
 *  - campaigns / campaign_recipients: the durable queue of an e-mail campaign. A recipient row is the unit of work and of idempotence: it moves
 *    queued -> sending -> sent | failed | skipped exactly once, which is what makes "never e-mailed twice" true across crashes and instances.
 *  - marketing_settings: ONE row (sending limits and the postal address printed in the footer).
 *  - users.marketing_opt_in_at / marketing_opt_out_at: consent, with its timestamp. pending_registrations remembers the sign-up checkbox until the
 *    e-mail address is proven.
 * Same conventions as the earlier migrations: TEXT ISO-8601 timestamps, idempotent statements, RLS with a policy for the application role only.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). */
export const ENGAGEMENT_GRANTS: Record<string, string> = {
  notifications: 'SELECT, INSERT, UPDATE',
  notification_recipients: 'SELECT, INSERT, UPDATE',
  campaigns: 'SELECT, INSERT, UPDATE, DELETE', // drafts can be deleted
  campaign_recipients: 'SELECT, INSERT, UPDATE',
  marketing_settings: 'SELECT, INSERT, UPDATE',
};

const tables = Object.keys(ENGAGEMENT_GRANTS);
const NOW_ISO = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export const m0008 = /* sql */ `
-- ── in-app notifications ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  body       TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 600),
  kind       TEXT NOT NULL CHECK (kind IN ('info','success','warning','important')),
  link       TEXT CHECK (link IS NULL OR link ~ '^/[^/]'  OR link = '/'),
  status     TEXT NOT NULL CHECK (status IN ('draft','sent','deleted')),
  audience   TEXT NOT NULL DEFAULT '{}',          -- JSON of the filters that were used (kept for the history)
  expires_at TEXT,
  created_by TEXT,                                -- staff id, or NULL for a notification the platform raised itself
  created_at TEXT NOT NULL,
  sent_at    TEXT,
  recipients INTEGER NOT NULL DEFAULT 0 CHECK (recipients >= 0)
);
CREATE INDEX IF NOT EXISTS idx_notifications_status_created ON notifications(status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS notification_recipients (
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL,                  -- = the notification's sent_at: the bell lists by it
  read_at         TEXT,
  PRIMARY KEY (notification_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_notif_recipients_account ON notification_recipients(account_id, created_at DESC, notification_id DESC);
CREATE INDEX IF NOT EXISTS idx_notif_recipients_unread  ON notification_recipients(account_id) WHERE read_at IS NULL;

-- ── e-mail campaigns ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS campaigns (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  subject      TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 120),
  preheader    TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL,                     -- the safe markup source (never HTML): see shared/src/campaign-markup.ts
  type         TEXT NOT NULL CHECK (type IN ('marketing','service')),
  status       TEXT NOT NULL CHECK (status IN ('draft','scheduled','sending','paused','sent','canceled','failed')),
  audience     TEXT NOT NULL DEFAULT '{}',
  scheduled_at TEXT,
  started_at   TEXT,
  completed_at TEXT,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_campaigns_created ON campaigns(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_active  ON campaigns(status) WHERE status IN ('scheduled','sending');

-- One row per (campaign, user): the unit of work. 'sending' is a lease: a row that stays there past the lease means the process died after
-- claiming it, and it is closed as failed ('interrupted') instead of being sent again - at most once, never twice.
CREATE TABLE IF NOT EXISTS campaign_recipients (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('queued','sending','sent','failed','skipped')),
  error       TEXT,                               -- a short fixed code, never a provider message or an address
  claimed_at  TEXT,
  sent_at     TEXT,
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_status ON campaign_recipients(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_sent   ON campaign_recipients(sent_at) WHERE status = 'sent';

CREATE TABLE IF NOT EXISTS marketing_settings (
  id             TEXT PRIMARY KEY CHECK (id = 'default'),
  per_second     INTEGER NOT NULL CHECK (per_second BETWEEN 1 AND 10),
  per_day        INTEGER NOT NULL CHECK (per_day BETWEEN 1 AND 5000),
  footer_address TEXT NOT NULL DEFAULT '',
  updated_at     TEXT NOT NULL,
  updated_by     TEXT
);
INSERT INTO marketing_settings (id, per_second, per_day, footer_address, updated_at, updated_by)
VALUES ('default', 2, 500, '', ${NOW_ISO}, 'system')
ON CONFLICT DO NOTHING;

-- ── consent ───────────────────────────────────────────────────────────────
-- Marketing e-mail needs an opt-in (never pre-ticked). The latest of the two timestamps wins: opted in = opt_in set and not older than opt_out.
ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_in_at  TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_out_at TEXT;
ALTER TABLE pending_registrations ADD COLUMN IF NOT EXISTS marketing_opt_in INTEGER NOT NULL DEFAULT 0;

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
${tables.map((t) => `GRANT ${ENGAGEMENT_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
