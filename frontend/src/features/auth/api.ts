import { OkSchema, DevMailSchema } from '@cashew/shared';
import { z } from 'zod';
import { get, post } from '../../lib/api';

export const verifyEmail = (token: string) => post('/api/auth/verify-email', { token }, { schema: OkSchema, expect401: true });
export const forgotPassword = (email: string) => post('/api/auth/forgot-password', { email }, { schema: OkSchema, expect401: true });
export const resetPassword = (token: string, password: string) =>
  post('/api/auth/reset-password', { token, password }, { schema: OkSchema, expect401: true });
export const devMailbox = () => get('/api/dev/mailbox', { schema: z.object({ data: z.array(DevMailSchema) }), expect401: true });
