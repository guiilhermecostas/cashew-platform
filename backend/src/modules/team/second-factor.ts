import type { Ctx } from '../../lib/context.js';
import { decryptField } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import type { UserRow } from '../../lib/session.js';
import { checkTotp } from '../../lib/totp.js';
import { LoginGuard } from '../auth/service.js';

/**
 * The authenticator code that confirms a change of who has access to an account (ADR-0026). The strictest rules of the system, the same as a withdrawal's:
 *  - the code is FRESH and single-use: it is CHECKED first (the lockout respected and counted), then SPENT in the same transaction as the change, so
 *    of two parallel requests carrying one code only one wins and a spent code is never accepted again;
 *  - a wrong code counts against the sign-in lockout AND the second-factor budget that only a correct code clears;
 *  - a wrong, an expired and a replayed code answer with the very same error.
 * The person must have two-step verification on: a team cannot be managed with a password alone.
 */
export const wrongTeamCode = () => new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });

/** The matched authenticator step of a valid, unspent code of this person, or throws. Does NOT spend the step: `claimStep` does, inside the transaction. */
export async function requireUserCode(
  ctx: Ctx,
  user: Pick<UserRow, 'id' | 'email'>,
  code: string,
  onFailure: () => Promise<void>,
): Promise<number> {
  const guard = new LoginGuard(ctx.db);
  const key = LoginGuard.key(user.email);
  const codeKey = LoginGuard.secondFactorKey(user.id);
  await guard.assertNotLocked(key);
  await guard.assertNotLocked(codeKey);
  const u = await ctx.db.one<Pick<UserRow, 'mfa_secret_enc' | 'mfa_last_step' | 'mfa_enabled_at'>>(
    'SELECT mfa_secret_enc, mfa_last_step, mfa_enabled_at FROM users WHERE id = ?',
    user.id,
  );
  if (!u?.mfa_enabled_at || !u.mfa_secret_enc)
    throw new AppError('mfa_required', 'Turn on two-factor authentication before managing your team.', 403);
  const last = u.mfa_last_step === null || u.mfa_last_step === undefined ? null : Number(u.mfa_last_step);
  const step = checkTotp(decryptField(ctx.env.encryptionKey, u.mfa_secret_enc, `user:${user.id}:mfa`), code, last);
  if (step === null) {
    await guard.fail(key);
    await guard.fail(codeKey);
    await onFailure();
    throw wrongTeamCode();
  }
  return step;
}

/** Spends an authenticator step. False when another request already spent it (or a later one). */
export async function claimStep(ctx: Ctx, userId: string, step: number): Promise<boolean> {
  const r = await ctx.db.run(
    'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
    step,
    userId,
    step,
  );
  return r.changes === 1;
}

/** A correct code proved the person: the failure budget starts again. */
export const clearCodeFailures = (ctx: Ctx, userId: string) => new LoginGuard(ctx.db).reset(LoginGuard.secondFactorKey(userId));
