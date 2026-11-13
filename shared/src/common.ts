import { z } from 'zod';

export const ERROR_CODES = [
  'validation_error',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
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
  /** Payout accounts: one active (in review or approved) account per currency. */
  'payout_account_exists',
  /** A live payout needs an APPROVED payout account in that currency (in review, rejected or missing). */
  'payout_account_not_approved',
  /** A short-lived request (e.g. "add a payout account") expired or was used up. */
  'request_expired',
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
