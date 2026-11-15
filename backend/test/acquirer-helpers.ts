import { randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import type { Mode, StaffRole } from '@cashew/shared';
import { staffClient, staffCode, type TestStaff } from './admin-helpers.js';
import { FakeStripe } from './fake-stripe.js';
import { makeApp, type Client, type TestCtx } from './helpers.js';

/** A body of letters and digits: what the body of a real Stripe key looks like. */
export const rnd = (n = 28) =>
  randomBytes(n * 2)
    .toString('base64')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, n)
    .padEnd(n, 'q');

export interface Keys {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
}
/** A fresh, well-formed set of Stripe keys for a mode (every call gives different ones). */
export const keysFor = (mode: Mode): Keys => ({
  secretKey: `sk_${mode}_${rnd()}`,
  publishableKey: `pk_${mode}_${rnd()}`,
  webhookSecret: `whsec_${rnd(32)}`,
});

/** A Stripe client per secret key, remembered, so a test can ask "which key did the platform use?". The fake answers with the mode of its key. */
export function fakeStripes() {
  const byKey = new Map<string, FakeStripe>();
  const factory = (key: string): FakeStripe => {
    let f = byKey.get(key);
    if (!f) {
      f = new FakeStripe();
      f.livemode = key.includes('_live_');
      byKey.set(key, f);
    }
    return f;
  };
  return { byKey, factory };
}

export const PATH = (mode: Mode, suffix = '') => `/api/admin/acquirer/stripe/${mode}${suffix}`;

/** PUT of keys with a fresh authenticator code (the live word is added for live unless overridden). */
export async function saveKeys(t: TestCtx, c: Client, s: TestStaff, mode: Mode, k: object, over: Record<string, unknown> = {}) {
  return c.put(PATH(mode), { ...k, totpCode: await staffCode(t, s), ...(mode === 'live' ? { confirm: 'LIVE' } : {}), ...over });
}
export async function removeKeys(t: TestCtx, c: Client, s: TestStaff, mode: Mode, over: Record<string, unknown> = {}) {
  return c.req('DELETE', PATH(mode), { totpCode: await staffCode(t, s), ...(mode === 'live' ? { confirm: 'LIVE' } : {}), ...over });
}

/** An administrator, signed in, on an app whose Stripe clients come from {@link fakeStripes}. */
export async function acquirerApp(extra: Record<string, string> = {}, role: StaffRole = 'admin') {
  const stripes = fakeStripes();
  const t = await makeApp(extra, { stripeFactory: stripes.factory });
  const who = await staffClient(t, role);
  return { t, ...stripes, ...who };
}

/** Starts every test from "nothing configured in the console". */
export async function resetAcquirer(t: TestCtx, stripes?: { byKey: Map<string, FakeStripe> }, staffId?: string) {
  await t.db.run('DELETE FROM acquirer_credentials');
  await t.db.run('DELETE FROM login_attempts');
  // The step-up window is open again, as right after signing in (a test may have closed it).
  const now = new Date().toISOString();
  if (staffId)
    await t.db.run('UPDATE staff_sessions SET step_up_at = ?, last_seen_at = ?, revoked_at = NULL WHERE staff_id = ?', now, now, staffId);
  await t.app.ctx.gateways.reload();
  stripes?.byKey.clear();
}

export const codeAt = (secret: string, offsetSteps: number) =>
  authenticator.clone({ epoch: Date.now() + offsetSteps * 30_000, window: 0 }).generate(secret);
