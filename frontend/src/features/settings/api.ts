import { z } from 'zod';
import {
  AuditEventSchema,
  MfaEnableResponseSchema,
  MfaSetupResponseSchema,
  OkSchema,
  PricingSchema,
  SessionInfoSchema,
  SessionSchema,
  UserSchema,
  type AuditEventDto,
  type SessionInfoDto,
} from '@cashew/shared';
import { del, get, patch, post } from '../../lib/api';

export const mfaStatusKey = ['account', 'mfa-status'] as const;
export const sessionsKey = ['account', 'sessions'] as const;
export const activityKey = ['account', 'activity'] as const;
export const pricingKey = ['account', 'pricing'] as const;

const MfaStatusSchema = z.object({ enabled: z.boolean(), backupCodesRemaining: z.number().int() });

export const updateProfile = (body: { firstName: string; lastName: string; phone: string }) =>
  patch('/api/account/profile', body, { schema: z.object({ user: UserSchema }) });
/** A wrong current password answers 401 invalid_credentials — that must not sign the user out, hence expect401. */
export const changePassword = (body: { currentPassword: string; newPassword: string }) =>
  post('/api/account/password', body, { schema: SessionSchema, expect401: true });
export const reauth = (password: string) => post('/api/auth/reauth', { password }, { schema: OkSchema, expect401: true });
export const resendVerificationEmail = () => post('/api/auth/verify-email/resend', {}, { schema: OkSchema });

export const getMfaStatus = () => get('/api/account/mfa/status', { schema: MfaStatusSchema });
export const mfaSetup = () => post('/api/account/mfa/setup', {}, { schema: MfaSetupResponseSchema });
export const mfaEnable = (code: string) =>
  post('/api/account/mfa/enable', { code }, { schema: MfaEnableResponseSchema.extend({ session: SessionSchema }) });
export const mfaDisable = (code: string) => post('/api/account/mfa/disable', { code }, { schema: OkSchema });
export const mfaRegenerate = (code: string) => post('/api/account/mfa/backup-codes', { code }, { schema: MfaEnableResponseSchema });

export const listSessions = async (): Promise<SessionInfoDto[]> =>
  (await get('/api/account/sessions', { schema: z.object({ data: z.array(SessionInfoSchema) }) })).data;
export const revokeSession = (id: string) => del(`/api/account/sessions/${encodeURIComponent(id)}`, { schema: OkSchema });
export const revokeOtherSessions = () => post('/api/account/sessions/revoke-others', {}, { schema: OkSchema });
export const listActivity = async (): Promise<AuditEventDto[]> =>
  (await get('/api/account/activity', { schema: z.object({ data: z.array(AuditEventSchema) }) })).data;

/** The rates this account is charged (read-only; staff change them). */
export const getPricing = () => get('/api/account/pricing', { schema: PricingSchema });
