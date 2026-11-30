import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Ctx } from '../../lib/context.js';

/**
 * The postback address of a Pix charge carries a token only this server can make: `<charge id>.<43 characters>`. The payment partner signs nothing, so this is
 * what tells a call meant for us from noise; and even a valid token only makes us ASK the partner about that one charge (the booking follows the answer).
 * The key is derived from the server's secret for this one purpose, so the token cannot be used for anything else (and nothing else can forge it).
 */
const CHARGE_ID = /^pxc_[A-Za-z0-9_-]{22}$/;
const MAC = /^[A-Za-z0-9_-]{43}$/;

const macOf = (ctx: Ctx, chargeId: string): string => {
  const key = createHmac('sha256', ctx.env.PASSWORD_PEPPER).update('pix-webhook-key').digest();
  return createHmac('sha256', key).update(`pix-webhook:${chargeId}`).digest('base64url');
};

export const pixWebhookToken = (ctx: Ctx, chargeId: string): string => `${chargeId}.${macOf(ctx, chargeId)}`;

/** The charge id the token is for, or null for anything that is not a token we made. Constant-time on the MAC. */
export function verifyPixToken(ctx: Ctx, token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 100) return null;
  const [id, mac, extra] = token.split('.');
  if (extra !== undefined || !id || !mac || !CHARGE_ID.test(id) || !MAC.test(mac)) return null;
  const want = Buffer.from(macOf(ctx, id));
  const got = Buffer.from(mac);
  return got.length === want.length && timingSafeEqual(got, want) ? id : null;
}
