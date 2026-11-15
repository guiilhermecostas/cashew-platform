import type { Ctx } from '../../lib/context.js';
import { decryptField } from '../../lib/crypto.js';
import { lockoutKey } from '../../lib/keyring.js';
import { AppError } from '../../lib/errors.js';
import { checkTotp } from '../../lib/totp.js';
import { LoginGuard } from '../auth/service.js';
import type { StaffRow } from './session.js';

/**
 * The staff member's authenticator code (TOTP), shared by everything that asks a staff member for one: signing in, the step-up, and the
 * acquirer keys (ADR-0019). The rules are the strictest of the system:
 *  - a code is valid for ONE time step and is spent exactly once: the step is CLAIMED atomically on `staff_users.mfa_last_step`, so of two parallel
 *    requests carrying the same code only one wins, and a spent code is never accepted again;
 *  - a wrong code counts against the staff member's sign-in lockout (the same key as the password), and an attacker who knows the password cannot reset it;
 *  - a wrong, an expired and a replayed code answer with the very same error.
 */

/** Lockout key of a staff e-mail address. Distinct from the merchants' (a different prefix), and known or unknown e-mail addresses are counted alike. */
export const staffKey = (email: string) => lockoutKey(`staff-login:${email.trim().toLowerCase()}`);

const aad = (staffId: string) => `staff:${staffId}:mfa`;
export const wrongStaffCode = () => new AppError('mfa_invalid', 'That code is not valid. Try again.', 401);

/** The matched time step of a code that is valid and not spent yet, or null. Does NOT spend it. Reads the stored last step fresh (not the request's copy). */
export async function peekStaffCode(ctx: Ctx, staff: Pick<StaffRow, 'id' | 'mfa_secret_enc'>, code: string): Promise<number | null> {
  const row = await ctx.db.one<{ mfa_last_step: number | null }>('SELECT mfa_last_step FROM staff_users WHERE id = ?', staff.id);
  const last = row?.mfa_last_step === null || row?.mfa_last_step === undefined ? null : Number(row.mfa_last_step);
  return checkTotp(decryptField(ctx.env.encryptionKey, staff.mfa_secret_enc, aad(staff.id)), code, last);
}

/** Spends a time step. False when another request already spent it (or a later one). */
export async function claimStaffStep(ctx: Ctx, staffId: string, step: number): Promise<boolean> {
  const claim = await ctx.db.run(
    'UPDATE staff_users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
    step,
    staffId,
    step,
  );
  return claim.changes === 1;
}

/** A valid authenticator code that was not used before, spent right now (sign-in and step-up). */
export async function verifyStaffCode(ctx: Ctx, staff: StaffRow, code: string): Promise<boolean> {
  const step = await peekStaffCode(ctx, staff, code);
  return step !== null && (await claimStaffStep(ctx, staff.id, step));
}

/**
 * The gate of a sensitive action: the lockout is respected and counted, and the code is checked WITHOUT being spent, so the caller can do slow work
 * (a call to the payment provider) and spend the code in the same transaction as the change. Returns the step to claim.
 * `onFailure` records the audit event of the failure.
 */
export async function requireStaffCode(ctx: Ctx, staff: StaffRow, code: string, onFailure: () => Promise<void>): Promise<number> {
  const guard = new LoginGuard(ctx.db);
  const key = staffKey(staff.email);
  await guard.assertNotLocked(key);
  const step = await peekStaffCode(ctx, staff, code);
  if (step === null) {
    await guard.fail(key);
    await onFailure();
    throw wrongStaffCode();
  }
  return step;
}

/** A correct code proved the person: the failure budget starts again. */
export const clearStaffCodeFailures = (ctx: Ctx, staff: Pick<StaffRow, 'email'>) => new LoginGuard(ctx.db).reset(staffKey(staff.email));
