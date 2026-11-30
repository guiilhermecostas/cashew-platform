import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CheckoutPublicSchema,
  CheckoutStatusSchema,
  PixCheckoutSchema,
  type CheckoutPublicDto,
  type MbwayCustomer,
  type PixStartRequest,
  type SandboxScenarioSchema,
} from '@cashew/shared';
import { z } from 'zod';
import { get, isApiError, post } from '../../lib/api';
import { msg, t } from '../../i18n';

export type CheckoutStatusDto = z.infer<typeof CheckoutStatusSchema>;
export type SandboxScenario = z.infer<typeof SandboxScenarioSchema>;

const enc = (id: string) => encodeURIComponent(id);

/** Public (no auth) details of a payment session. The unguessable id in the URL is the only credential. */
export const fetchCheckout = (id: string, signal?: AbortSignal) =>
  get(`/api/checkout/${enc(id)}`, { schema: CheckoutPublicSchema, expect401: true, ...(signal ? { signal } : {}) });
export const fetchCheckoutStatus = (id: string, signal?: AbortSignal) =>
  get(`/api/checkout/${enc(id)}/status`, { schema: CheckoutStatusSchema, expect401: true, ...(signal ? { signal } : {}) });

export function useCheckout(id: string) {
  return useQuery({
    queryKey: ['checkout', id],
    queryFn: ({ signal }) => fetchCheckout(id, signal),
    staleTime: 0,
    gcTime: 0,
    retry: (count, err) => (isApiError(err) && err.status >= 400 && err.status < 500 ? false : count < 2),
  });
}

/** Sandbox gateway only: the server decides the outcome of the chosen scenario (nothing is decided in the browser). */
export function useSandboxConfirm(id: string) {
  return useMutation({
    mutationFn: (scenario: SandboxScenario) => post(`/api/checkout/${enc(id)}/sandbox-confirm`, { scenario }, { expect401: true }),
  });
}

/** The customer starts an MB WAY payment: the server asks them in their MB WAY app and answers with the attempt (awaiting_approval). */
export function useMbwayStart(id: string) {
  return useMutation({
    mutationFn: (body: { name: string; phone: string; taxId: string }) =>
      post(`/api/checkout/${enc(id)}/mbway`, body, { schema: CheckoutStatusSchema, expect401: true }),
  });
}
export type MbwayInput = Pick<MbwayCustomer, 'name' | 'phone' | 'taxId'>;

export type CheckoutState = 'ready' | 'paid' | 'failed' | 'retry' | 'expired' | 'closed';

/**
 * What the page should show for a loaded session. `retry` = a failed attempt that can still be paid again.
 * The server is the source of truth: a session without clientSecret (stripe) is closed even if it is not expired.
 */
export function checkoutState(c: CheckoutPublicDto, now = Date.now()): CheckoutState {
  if (c.status === 'succeeded' || c.status === 'refunded') return 'paid';
  const expired = c.status === 'expired' || Date.parse(c.expiresAt) <= now;
  // The server only hands out the secrets while the payment can still be paid (sandbox included).
  // MB WAY needs no secrets: a link that offers it can be paid (again) until it expires.
  // Pix needs none either (the code is made when the customer asks for it).
  const hasForm = (!!c.clientSecret && !!c.publishableKey) || c.paymentMethods.includes('mbway') || c.paymentMethods.includes('pix');
  if (c.status === 'expired') return 'expired';
  if (c.status === 'failed') return !expired && hasForm ? 'retry' : 'failed';
  if (expired) return 'expired';
  return hasForm ? 'ready' : 'closed';
}

/** https (or http://localhost for development) only — same rule as the API. */
export function safeReturnUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    return u.protocol === 'https:' || local ? u.toString() : null;
  } catch {
    return null;
  }
}

const FAILURE: Record<string, string> = {
  card_declined: msg('Your card was declined. Try another card or contact your bank.'),
  generic_decline: msg('Your card was declined. Try another card or contact your bank.'),
  declined: msg('Your card was declined. Try another card or contact your bank.'),
  insufficient_funds: msg('Your card has insufficient funds. Try another card.'),
  expired_card: msg('Your card has expired. Try another card.'),
  incorrect_cvc: msg("The card's security code is incorrect. Check it and try again."),
  incorrect_number: msg('The card number is incorrect. Check it and try again.'),
  authentication_failed: msg('We could not verify your identity with your bank (3-D Secure). Try again or use another card.'),
  authentication_required: msg('Your bank requires extra authentication (3-D Secure). Try again to complete it.'),
  processing_error: msg('Something went wrong while processing your card. Try again in a moment.'),
  mbway_declined: msg('The payment was declined in the MB WAY app. No money was taken.'),
  mbway_rejected: msg('MB WAY or your bank did not authorise the payment. No money was taken.'),
  mbway_expired: msg('The MB WAY request expired before it was approved. No money was taken.'),
  pix_expired: msg('The Pix code was not paid in time. No money was taken.'),
  pix_canceled: msg('The Pix code was cancelled and can no longer be paid. No money was taken.'),
  expired: msg('This payment link has expired.'),
  canceled: msg('This payment was canceled.'),
};
/** Human message for a failureCode (never shows raw codes to the customer). */
export const failureMessage = (code: string | null | undefined) =>
  t((code && FAILURE[code]) || msg('The payment could not be completed. No money was taken. Please try again.'));

/** The customer asks for the Pix code: the server answers with the charge (`pending`, with the code and the QR image). */
const PixStartResponse = z.union([
  PixCheckoutSchema,
  z
    .object({ pix: PixCheckoutSchema })
    .passthrough()
    .transform((r) => r.pix),
]);
export function usePixStart(id: string) {
  return useMutation({
    mutationFn: (body: PixStartRequest) => post(`/api/checkout/${enc(id)}/pix`, body, { schema: PixStartResponse, expect401: true }),
  });
}
