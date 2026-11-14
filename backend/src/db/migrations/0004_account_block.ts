/**
 * Blocking a merchant account (ADR-0016): three nullable columns on `accounts` and an index for the "blocked" filter of the staff console.
 *
 *  - blocked_at    set = the account is blocked (no payouts, no payments API); NULL = active.
 *  - blocked_by    the staff member who blocked it (their id).
 *  - block_reason  an INTERNAL note for the team (never sent to the merchant). The history of blocks and unblocks lives in the audit trail.
 *
 * Idempotent like the other migrations. No new table, so no new grant: `accounts` is already SELECT / INSERT / UPDATE for the application role.
 */
export const m0004 = /* sql */ `
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blocked_at   TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blocked_by   TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS block_reason TEXT;

-- The three columns always change together: a block has a time and an author, an active account has none of them.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_block_consistent') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_block_consistent
      CHECK ((blocked_at IS NULL AND blocked_by IS NULL AND block_reason IS NULL) OR (blocked_at IS NOT NULL AND blocked_by IS NOT NULL));
  END IF;
END
$$;

-- Few accounts are ever blocked: a partial index keeps the overview count and the "blocked only" filter cheap.
CREATE INDEX IF NOT EXISTS idx_accounts_blocked ON accounts(blocked_at) WHERE blocked_at IS NOT NULL;
`;
