/**
 * Sale notifications on the phone (ADR-0045).
 *
 *  - push_subscriptions: one row per DEVICE that turned the notification on. `realm` says whose it is: a dashboard user (`user_id` + `account_id`: the
 *    sales of that account) or a staff member (`staff_id`: the sales of every account). The address of the push service and the two keys are encrypted
 *    (AES-256-GCM, AAD "push:<id>"); only the SHA-256 of the address is indexed, which is what makes one device belong to one person at a time.
 *  - push_outbox: one row per paid live sale that still has to be announced, written in the SAME transaction that books the sale (announced if and only
 *    if booked, like the outbound webhooks) and sent by a background worker; finished rows are removed after a day.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the tables added here (merged with the others' in ./grants.ts). */
export const PUSH_GRANTS: Record<string, string> = {
  push_subscriptions: 'SELECT, INSERT, UPDATE, DELETE',
  push_outbox: 'SELECT, INSERT, UPDATE, DELETE',
};
const tables = Object.keys(PUSH_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0024 = /* sql */ `
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id            TEXT PRIMARY KEY,
  realm         TEXT NOT NULL CHECK (realm IN ('merchant', 'staff')),
  user_id       TEXT REFERENCES users(id) ON DELETE CASCADE,
  account_id    TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  staff_id      TEXT REFERENCES staff_users(id) ON DELETE CASCADE,
  endpoint_hash TEXT NOT NULL UNIQUE,
  endpoint_enc  TEXT NOT NULL,
  keys_enc      TEXT NOT NULL,
  lang          TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'pt-BR')),
  failures      INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  created_at    TEXT NOT NULL CHECK (created_at ~ ${ISO}),
  last_ok_at    TEXT CHECK (last_ok_at IS NULL OR last_ok_at ~ ${ISO}),
  CHECK (
    (realm = 'merchant' AND user_id IS NOT NULL AND account_id IS NOT NULL AND staff_id IS NULL)
    OR (realm = 'staff' AND staff_id IS NOT NULL AND user_id IS NULL AND account_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_account ON push_subscriptions (account_id) WHERE realm = 'merchant';
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_staff ON push_subscriptions (staff_id, created_at);

-- payment_id  the sale (a session id): one announcement per sale, whatever happens twice.
-- delivered   JSON array of the subscription ids that already accepted it: a retry never tells the same phone twice.
-- next_at     when it is due (a failed attempt is tried again a little later); sent_at is set when it is done or given up.
CREATE TABLE IF NOT EXISTS push_outbox (
  payment_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  currency   TEXT NOT NULL CHECK (currency IN ('USD', 'EUR', 'BRL')),
  amount     BIGINT NOT NULL CHECK (amount > 0),
  attempts   INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  delivered  TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL CHECK (created_at ~ ${ISO}),
  next_at    TEXT NOT NULL CHECK (next_at ~ ${ISO}),
  sent_at    TEXT CHECK (sent_at IS NULL OR sent_at ~ ${ISO})
);
CREATE INDEX IF NOT EXISTS idx_push_outbox_due ON push_outbox (next_at) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_push_outbox_sent ON push_outbox (sent_at) WHERE sent_at IS NOT NULL;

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
${tables.map((t) => `GRANT ${PUSH_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
