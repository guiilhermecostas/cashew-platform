import { z } from 'zod';
import { CurrencySchema } from './payments.js';
import { BankAccountRequestSchema, BankAccountSchema } from './kyc.js';
import { IsoDate } from './common.js';

/**
 * Payout accounts added AFTER identity approval (Settings > Payouts). Changing where money goes needs two independent proofs:
 * a code sent to the user's e-mail and a code from their authenticator app, then a manual review before an account can receive live payouts.
 * Before approval, accounts are added through the verification wizard (`/api/kyc/bank-accounts`).
 */
export const PAYOUT_CODE_LENGTH = 6;
export const PAYOUT_REQUEST_TTL_MINUTES = 10;

/** Step 1: the same body (and validation) as the verification wizard's bank form. */
export const PayoutAccountRequestBodySchema = BankAccountRequestSchema;
export type PayoutAccountRequestBody = z.infer<typeof PayoutAccountRequestBodySchema>;

const sixDigits = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

export const PayoutAccountRequestResponseSchema = z.object({
  /** Opaque, unguessable; hashed at rest. Keep it in memory only. */
  requestId: z.string(),
  currency: CurrencySchema,
  /** Masked label of the account being added ("Account •••• 6789"): last 4 only. */
  label: z.string(),
  emailMasked: z.string(),
  codeLength: z.number().int(),
  expiresAt: IsoDate,
  resendAvailableAt: IsoDate,
});
export type PayoutAccountRequestResponse = z.infer<typeof PayoutAccountRequestResponseSchema>;

/** Step 2: BOTH factors in one call. */
export const PayoutAccountConfirmSchema = z.object({ emailCode: sixDigits, totpCode: sixDigits }).strict();
export type PayoutAccountConfirm = z.infer<typeof PayoutAccountConfirmSchema>;

/** Removing an in-review or approved account: the authenticator code (the password step-up is a separate, session-level check). */
export const PayoutAccountRemoveSchema = z.object({ totpCode: sixDigits }).strict();
export type PayoutAccountRemove = z.infer<typeof PayoutAccountRemoveSchema>;

export const PayoutAccountListSchema = z.object({ data: z.array(BankAccountSchema) });
export type PayoutAccountList = z.infer<typeof PayoutAccountListSchema>;

/** Dev-only: reject with a reason shown to the owner. */
export const PayoutAccountRejectSchema = z.object({ reason: z.string().trim().min(1).max(300).optional() }).strict();
