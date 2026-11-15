import { z } from 'zod';
import { emailSchema, mfaCodeSchema, nameSchema, passwordSchema, phoneSchema } from './validators.js';
import { IsoDate, OkSchema } from './common.js';
import { KycStatusSchema } from './enums.js';

export const SignupRequestSchema = z
  .object({
    firstName: nameSchema,
    lastName: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    password: passwordSchema,
    acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms to continue' }) }),
    /** Optional and never pre-ticked: product updates by e-mail (ADR-0021). Stored with the time it was given. */
    marketingOptIn: z.boolean().optional(),
  })
  .strict();
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

/**
 * Sign-up is a 3-step flow and the account does NOT exist until the e-mail address is proven:
 *   1. POST /auth/signup/start   (this body)  → a 6-digit code is e-mailed, a short-lived `registrationId` is returned
 *   2. POST /auth/signup/verify  { registrationId, code } → the account is created (e-mail already verified) and the user is signed in
 *   3. POST /auth/signup/resend  { registrationId }       → a fresh code (cool-down + hourly cap)
 * `SignupRequestSchema` is the body of step 1.
 */
export const SIGNUP_CODE_LENGTH = 6;
/** How long a sign-up code stays valid. */
export const SIGNUP_CODE_TTL_MINUTES = 10;
export const SignupStartResponseSchema = z.object({
  /** Opaque, unguessable handle of the pending registration. Keep it in memory only. */
  registrationId: z.string(),
  /** After this the code (and registration) is dead — start again. */
  expiresAt: IsoDate,
  /** The "Resend code" button unlocks at this time. */
  resendAvailableAt: IsoDate,
  codeLength: z.literal(SIGNUP_CODE_LENGTH),
  /** "a***@example.com" — to show where the code was sent without echoing the full address back. */
  emailMasked: z.string(),
});
export type SignupStartResponse = z.infer<typeof SignupStartResponseSchema>;
export const SignupVerifyRequestSchema = z
  .object({
    registrationId: z.string().min(20).max(120),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  })
  .strict();
export const SignupResendRequestSchema = z.object({ registrationId: z.string().min(20).max(120) }).strict();

export const LoginRequestSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict();
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const UserSchema = z.object({
  id: z.string(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string(),
  emailVerified: z.boolean(),
  mfaEnabled: z.boolean(),
  createdAt: IsoDate,
});
export type UserDto = z.infer<typeof UserSchema>;

export const AccountSchema = z.object({
  id: z.string(),
  kycStatus: KycStatusSchema,
  /** True once KYC is approved: live mode, live API keys and live payouts are unlocked. */
  liveEnabled: z.boolean(),
  /** True while staff have blocked the account (no payouts, no payments API). The reason is internal and is never sent. */
  blocked: z.boolean(),
});
export type AccountDto = z.infer<typeof AccountSchema>;

export const SessionSchema = z.object({
  user: UserSchema,
  account: AccountSchema,
  /** Send as the `x-csrf-token` header on every POST/PUT/PATCH/DELETE. */
  csrfToken: z.string(),
  expiresAt: IsoDate,
});
export type SessionDto = z.infer<typeof SessionSchema>;

export const LoginResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), session: SessionSchema }),
  z.object({ status: z.literal('mfa_required'), challengeId: z.string(), expiresAt: IsoDate }),
]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const MfaLoginRequestSchema = z.object({ challengeId: z.string().min(10).max(80), code: mfaCodeSchema }).strict();
export type MfaLoginRequest = z.infer<typeof MfaLoginRequestSchema>;

export const VerifyEmailRequestSchema = z.object({ token: z.string().min(20).max(200) }).strict();
export const ForgotPasswordRequestSchema = z.object({ email: emailSchema }).strict();
export const ResetPasswordRequestSchema = z.object({ token: z.string().min(20).max(200), password: passwordSchema }).strict();
export const ReauthRequestSchema = z.object({ password: z.string().min(1).max(128) }).strict();
export { OkSchema };
