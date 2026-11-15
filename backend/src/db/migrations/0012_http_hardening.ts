/**
 * HTTP hardening (AUDIT-HTTP-05, -08).
 *
 *  - `login_attempts.subject`: groups the counters that belong to one subject (for the staff console: one e-mail address has one counter per client
 *    network plus a high shared ceiling). Whoever recovers the account (`npm run admin:reset`) can then clear ALL of them with one statement, which a
 *    set of keys that are one-way hashes could not offer. NULL for every other counter. Nothing else changes: the table and its grants are the same.
 */
export const m0012 = /* sql */ `
ALTER TABLE login_attempts ADD COLUMN IF NOT EXISTS subject TEXT;
CREATE INDEX IF NOT EXISTS idx_login_attempts_subject ON login_attempts(subject) WHERE subject IS NOT NULL;
`;
