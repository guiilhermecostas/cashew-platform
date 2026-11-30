import { z } from 'zod';
import {
  PayoutAccountListSchema,
  PayoutAccountRequestResponseSchema,
  PayoutNetworkSchema,
  type AnyPayoutAccountRequestBody,
  type PayoutAccountStatus,
  type PayoutAccountConfirm,
  type PayoutAccountRemove,
} from '@cashew/shared';
import { get, post } from '../../lib/api';

export const payoutAccountsKey = ['payout-accounts'] as const;

export const listPayoutAccounts = () => get('/api/payout-accounts', { schema: PayoutAccountListSchema });
/** Step A: validates, e-mails a code. The returned requestId lives in memory only. */
export const startPayoutAccount = (body: AnyPayoutAccountRequestBody) =>
  post('/api/payout-accounts/requests', body, { schema: PayoutAccountRequestResponseSchema });
/** Step B: BOTH codes in one call. */
export const confirmPayoutAccount = (requestId: string, body: PayoutAccountConfirm) =>
  post(`/api/payout-accounts/requests/${encodeURIComponent(requestId)}/confirm`, body, {
    schema: z.object({
      ok: z.literal(true),
      accountId: z.string(),
      kind: z.literal('pix').optional(),
      network: PayoutNetworkSchema.nullable(),
      label: z.string(),
    }),
  });
export const resendPayoutCode = (requestId: string) =>
  post(`/api/payout-accounts/requests/${encodeURIComponent(requestId)}/resend`, {}, { schema: PayoutAccountRequestResponseSchema });
/** `body` is omitted for a rejected account (it is only dismissed: no authenticator code). */
export const removePayoutAccount = (id: string, body?: PayoutAccountRemove) =>
  post(`/api/payout-accounts/${encodeURIComponent(id)}/remove`, body ?? {}, { schema: PayoutAccountListSchema });

export const STATUS_LABEL: Record<PayoutAccountStatus, string> = { in_review: 'In review', approved: 'Approved', rejected: 'Rejected' };
