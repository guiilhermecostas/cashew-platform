/**
 * Webhook logs and the retry policy of an endpoint (ADR-0027).
 *
 *  - webhooks.retry_max_attempts / retry_delay_seconds: how THIS endpoint retries a failed delivery. Defaults are exactly what every endpoint did until
 *    now (8 attempts, the progressive schedule), so nothing changes for an endpoint nobody edits. `retry_delay_seconds` NULL = the progressive schedule;
 *    a number = one fixed wait between attempts, never below 30 seconds (a failing endpoint is not to be hammered).
 *  - webhook_attempts: one row per attempt of a delivery, with what the receiving server answered (status, content type, Location, and the first
 *    2 000 characters of a text body). It is the log behind the eye in the dashboard. Written once, never changed (the application role has no UPDATE
 *    privilege); it goes with its delivery, event and endpoint (ON DELETE CASCADE), so the existing 30-day retention covers it.
 *
 * Same conventions as the other migrations: TEXT ISO-8601 timestamps (checked), idempotent statements, Row Level Security with a policy for the
 * application role only, and no privilege at all for the Data API roles.
 */

/** Privileges of the application role on the table added here (merged with the others' in ./grants.ts). A log: read and append, nothing else. */
export const WEBHOOK_LOG_GRANTS: Record<string, string> = {
  webhook_attempts: 'SELECT, INSERT',
};
const tables = Object.keys(WEBHOOK_LOG_GRANTS);

const ISO = `'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'`;

export const m0016 = /* sql */ `
-- ── the retry policy of an endpoint ───────────────────────────────────────
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS retry_max_attempts INTEGER NOT NULL DEFAULT 8;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS retry_delay_seconds INTEGER;
ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS webhooks_retry_max_attempts_range;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_retry_max_attempts_range CHECK (retry_max_attempts BETWEEN 1 AND 8);
ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS webhooks_retry_delay_range;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_retry_delay_range CHECK (retry_delay_seconds IS NULL OR retry_delay_seconds BETWEEN 30 AND 86400);

-- ── the log of attempts ───────────────────────────────────────────────────
-- response_body is untrusted text from a third party: cut to 2 000 characters, no NUL, shown as plain text only. response_status / error repeat what
-- the delivery row keeps for its LAST attempt, here for EVERY attempt.
CREATE TABLE IF NOT EXISTS webhook_attempts (
  id                    TEXT PRIMARY KEY,                                  -- att_...
  delivery_id           TEXT NOT NULL REFERENCES webhook_deliveries(id) ON DELETE CASCADE,
  attempt               INTEGER NOT NULL CHECK (attempt >= 1),
  at                    TEXT NOT NULL CHECK (at ~ ${ISO}),
  response_status       INTEGER CHECK (response_status IS NULL OR response_status BETWEEN 100 AND 599),
  duration_ms           INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  error                 TEXT,                                              -- the same short fixed codes as webhook_deliveries.error
  response_content_type TEXT CHECK (response_content_type IS NULL OR length(response_content_type) <= 200),
  response_location     TEXT CHECK (response_location IS NULL OR length(response_location) <= 500),
  response_body         TEXT CHECK (response_body IS NULL OR length(response_body) <= 2000),
  response_truncated    BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (delivery_id, attempt)
);
CREATE INDEX IF NOT EXISTS idx_webhook_attempts_delivery ON webhook_attempts (delivery_id, attempt);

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
${tables.map((t) => `GRANT ${WEBHOOK_LOG_GRANTS[t]} ON ${t} TO cashew_app;`).join('\n')}
`;
