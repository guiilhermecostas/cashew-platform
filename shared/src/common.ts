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
  /** Staff asked the account for a new face verification: money cannot leave (payouts, Pix, payout accounts) until it is recorded (ADR-0036). */
  'face_verification_pending',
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
  /** Pix (ADR-0032): the payer's phone is not a Brazilian mobile number, the CPF/CNPJ is not valid, Pix was asked for in a currency other than BRL, or BRL was asked for without Pix. */
  'pix_phone_invalid',
  'pix_tax_id_invalid',
  'pix_currency_must_be_brl',
  'brl_requires_pix',
  /** Face verification (ADR-0031). The link in the e-mail is unknown, expired, replaced or malformed: one answer for all of them, so it reveals nothing. */
  'face_link_invalid',
  /** Staff cannot approve a Brazilian application before its face recording exists. */
  'face_required',
  /** The recording of this verification already exists (one per link), or there is nothing left to send. */
  'face_already_recorded',
  /** Face verification is not switched on (FACE_VERIFICATION=off) or does not apply to this account. */
  'face_unavailable',
  /** The mail transport did not accept the message with the link. Safe to try again. */
  'face_mail_failed',
  /** PIX OUT (ADR-0034): the capability is not on for this merchant (staff and/or the owner has not switched it on, or it is still cooling off), or the key does not carry it. */
  'pix_out_not_enabled',
  /** A large Pix withdrawal must be approved by staff before it can be sent. */
  'approval_required',
  /** The same recipient and amount were asked for a moment ago under another Idempotency-Key: a probable duplicate. */
  'duplicate_payout',
  /** A Pix key cannot receive a withdrawal for a while after it was approved (anti-takeover). */
  'pix_key_cooling_off',
  /** Pix withdrawals: too many requests in the last hour. */
  'pix_velocity_exceeded',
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
