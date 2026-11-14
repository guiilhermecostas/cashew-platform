/**
 * Country-specific identity documents (ADR-0018): every uploaded file now says WHICH kind of document it is and which SIDE, and there is a fourth
 * slot (the company's tax registration).
 *
 *  - kind  stable id from the catalogue (shared/src/kyc-countries.ts), e.g. 'rg', 'cnh', 'passport'.
 *  - side  'front' | 'back' | 'single'.
 *  - Files uploaded before this migration keep kind = side = NULL ("legacy"): they still satisfy their slot, nobody can create such a row any more.
 *  - Two files for the same (account, slot, kind, side) cannot exist: the database backs the "a newer upload replaces the older one" rule, so two
 *    uploads racing for the same slot can never both survive.
 *
 * Idempotent like the other migrations. No new table, so no new grant: `kyc_documents` is already SELECT / INSERT / DELETE for the application role.
 */
export const m0006 = /* sql */ `
ALTER TABLE kyc_documents ADD COLUMN IF NOT EXISTS kind TEXT;
ALTER TABLE kyc_documents ADD COLUMN IF NOT EXISTS side TEXT;

-- the slot list gains 'company_tax_registration'
ALTER TABLE kyc_documents DROP CONSTRAINT IF EXISTS kyc_documents_type_check;
ALTER TABLE kyc_documents ADD CONSTRAINT kyc_documents_type_check
  CHECK (type IN ('identity_document','proof_of_address','company_registration','company_tax_registration'));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kyc_documents_kind_side_valid') THEN
    ALTER TABLE kyc_documents ADD CONSTRAINT kyc_documents_kind_side_valid
      CHECK (
        (kind IS NULL AND side IS NULL)
        OR (kind IS NOT NULL AND side IS NOT NULL AND kind ~ '^[a-z0-9_]{1,40}$' AND side IN ('front','back','single'))
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_kyc_documents_slot_side ON kyc_documents(account_id, type, kind, side) WHERE kind IS NOT NULL;
`;
