import { authenticator } from 'otplib';
import { expect } from 'vitest';
import type { StaffRole } from '@cashew/shared';
import { createStaff } from '../src/modules/admin/provision.js';
import { recordPayment } from '../src/modules/payments/payments.js';
import { Client, completeKyc, makeApp, ORIGIN, signedUp, uniqueEmail, verifyEmail, type TestCtx } from './helpers.js';

export interface TestStaff {
  id: string;
  email: string;
  role: StaffRole;
  /** The permanent password (set directly, as after the first sign-in) unless `temporary` was asked for. */
  password: string;
  secret: string;
}
export const STAFF_PASSWORD = 'staff-horse-battery-staple-7';

/** A staff member created the way the CLI does. By default the temporary password is already replaced (the usual state); `temporary: true` keeps it. */
export async function makeStaff(
  t: TestCtx,
  role: StaffRole = 'admin',
  opts: { temporary?: boolean; email?: string; name?: string; permissions?: string[] } = {},
): Promise<TestStaff> {
  const c = await createStaff(t.app.ctx, {
    email: opts.email ?? uniqueEmail(),
    name: opts.name ?? `Test ${role}`,
    ...(opts.permissions ? { permissions: opts.permissions } : { role }),
  });
  let password = c.temporaryPassword;
  if (!opts.temporary) {
    const { hashPassword } = await import('../src/lib/password.js');
    password = STAFF_PASSWORD;
    await t.db.run(
      'UPDATE staff_users SET password_hash = ?, must_change_password = 0 WHERE id = ?',
      await hashPassword(t.env.PASSWORD_PEPPER, password),
      c.id,
    );
  }
  return { id: c.id, email: c.email, role: c.role, password, secret: c.totpSecret };
}

/** A valid authenticator code that was NOT used yet (replay protection is moved back first; use one code twice to test replay). */
export async function staffCode(t: TestCtx, s: Pick<TestStaff, 'id' | 'secret'>): Promise<string> {
  await t.db.run('UPDATE staff_users SET mfa_last_step = ? WHERE id = ?', Math.floor(Date.now() / 30_000) - 10, s.id);
  return authenticator.generate(s.secret);
}

/** Password, then a fresh authenticator code: a signed-in staff client (cookie + CSRF token kept like a browser does). */
export async function staffLogin(t: TestCtx, s: TestStaff, opts: { ip?: string } = {}) {
  const c = new Client(t.app, opts);
  const l = await c.post('/api/admin/auth/login', { email: s.email, password: s.password });
  expect(l.status, JSON.stringify(l.body)).toBe(200);
  const m = await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: await staffCode(t, s) });
  expect(m.status, JSON.stringify(m.body)).toBe(200);
  return { c, session: m.body };
}

/** Another authenticator code, newer than the last one: unlocks decisions for five minutes. */
export async function stepUp(t: TestCtx, c: Client, s: TestStaff) {
  const r = await c.post('/api/admin/auth/reauth', { code: await staffCode(t, s) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

/** A staff member of that role, signed in. */
export async function staffClient(t: TestCtx, role: StaffRole = 'admin') {
  const staff = await makeStaff(t, role);
  const { c, session } = await staffLogin(t, staff);
  return { staff, c, session };
}

/** A merchant whose verification is waiting for review (the whole wizard done and submitted). */
export async function pendingMerchant(t: TestCtx) {
  const u = await signedUp(t);
  await verifyEmail(t, u.email);
  await completeKyc(u.c);
  const sub = await u.c.post('/api/kyc/submit');
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  return { ...u, accountId: u.session.account.id as string };
}

/** A live succeeded payment for a merchant (and its ledger entries), as the sandbox/Stripe path records it. */
export const livePayment = (t: TestCtx, accountId: string, amount = 5000, over: Partial<Parameters<typeof recordPayment>[1]> = {}) =>
  recordPayment(t.app.ctx, {
    accountId,
    mode: 'live',
    amount,
    currency: 'USD',
    outcome: 'succeeded',
    customerEmail: 'buyer@example.com',
    ...over,
  });

export { ORIGIN, makeApp };
