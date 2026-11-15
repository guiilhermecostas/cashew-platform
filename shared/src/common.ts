import { z } from 'zod';

export const ERROR_CODES = [
  'validation_error',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  /** Password hashing (or another scarce resource) is saturated: retry after the delay in `Retry-After`. */
  'service_busy',
  /** The server cannot store uploads right now (disk almost full). Nothing was saved. */
  'storage_unavailable',
  'internal_error',
  'invalid_credentials',
  'account_locked',
  'mfa_required',
  'mfa_invalid',
  'csrf_invalid',
  'origin_invalid',
  'email_not_verified',
  'email_taken',
  'weak_password',
  'token_invalid',
  'recent_auth_required',
  /** The account was blocked by Cash.ew staff: no payouts, no payments API. Contact support. */
  'account_blocked',
  /** Staff console: a temporary password must be replaced before anything else. */
  'password_change_required',
  'kyc_required',
  'kyc_invalid_state',
  'insufficient_funds',
  'live_mode_unavailable',
  'file_rejected',
  /** Public API (`/v1`): missing, malformed, unknown or revoked secret key — always the same answer. */
  'code_invalid',
  'registration_expired',
  'invalid_api_key',
  /** No Stripe keys are configured for this mode (live never falls back to the sandbox). */
  'payments_unavailable',
  /** The payment provider failed or is unreachable. Safe to retry. */
  'processor_unavailable',
  'idempotency_conflict',
  'payment_not_refundable',
  /** Payout accounts (USDT wallets): the same network + address is already registered. */
  'payout_account_exists',
  /** Payout accounts: the merchant already has the maximum number of active wallets. */
  'payout_account_limit',
  /** A live withdrawal needs an APPROVED payout account (in review, rejected or missing). */
  'payout_account_not_approved',
  /** EUR balances cannot be withdrawn until staff have set the EUR→USD rate. */
  'fx_rate_unavailable',
  /** A live withdrawal is paused after the password or the two-factor authentication changed (anti-takeover). */
  'withdrawals_paused',
  /** A wallet cannot receive a live withdrawal for a while after it was approved (anti-takeover). */
  'wallet_cooling_off',
  /** The withdrawal is above the limit of one withdrawal or of the rolling 24 hours. */
  'withdrawal_limit_exceeded',
  /** A short-lived request (e.g. "add a payout account") expired or was used up. */
  'request_expired',
  /** MB WAY (ADR-0022): the customer's phone is not a Portuguese mobile number, the NIF is not valid, or the currency is not EUR. */
  'mbway_phone_invalid',
  'mbway_tax_id_invalid',
  'mbway_currency_must_be_eur',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Every non-2xx response uses this envelope. `message` is safe to show to end users. */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    /** Field-level validation problems, keyed by field path (e.g. "password"). */
    fields: z.record(z.string()).optional(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const paginated = <T extends z.ZodTypeAny>(item: T) => z.object({ data: z.array(item), nextCursor: z.string().nullable() });

export const IsoDate = z.string().datetime({ offset: true });
export const OkSchema = z.object({ ok: z.literal(true) });
