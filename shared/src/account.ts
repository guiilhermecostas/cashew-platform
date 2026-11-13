import { z } from 'zod';
import { IsoDate } from './common.js';
import { mfaCodeSchema, nameSchema, passwordSchema, phoneSchema, totpCodeSchema } from './validators.js';

export const UpdateProfileRequestSchema = z.object({ firstName: nameSchema, lastName: nameSchema, phone: phoneSchema }).strict();
export const ChangePasswordRequestSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }).strict();

export const MfaSetupResponseSchema = z.object({
  /** Base32 secret for manual entry. Shown once; it is only persisted after `mfa/enable` succeeds. */
  secret: z.string(),
  otpauthUrl: z.string(),
  qrDataUrl: z.string(),
});
export const MfaEnableRequestSchema = z.object({ code: totpCodeSchema }).strict();
export const MfaEnableResponseSchema = z.object({ backupCodes: z.array(z.string()) });
export const MfaDisableRequestSchema = z.object({ code: mfaCodeSchema }).strict();

export const SessionInfoSchema = z.object({
  id: z.string(),
  current: z.boolean(),
  createdAt: IsoDate,
  lastSeenAt: IsoDate,
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type SessionInfoDto = z.infer<typeof SessionInfoSchema>;

export const AuditEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  createdAt: IsoDate,
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type AuditEventDto = z.infer<typeof AuditEventSchema>;
