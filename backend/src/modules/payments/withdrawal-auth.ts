import type { Ctx } from '../../lib/context.js';
import { decryptField } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import type { UserRow } from '../../lib/session.js';
import { checkTotp } from '../../lib/totp.js';
import { LoginGuard } from '../auth/service.js';

/**
 * The authenticator code of a LIVE withdrawal request or cancellation (ADR-0017). It is the second proof, on top of the session, the CSRF token and
 * the recent password confirmation, so it is held to the strictest rules of the system:
 *  - it must be FRESH and single-use: the time step is remembered (`users.mfa_last_step`) and a step at or before it is refused; the step is CLAIMED
 *    atomically inside the transaction that moves the money (see `createPayout` / `cancelPayout`), after every other rule has passed;
 *  - a wrong code counts against the same lockout as signing in (`LoginGuard`: 5 failures lock the user for 15 minutes, doubling), so guessing the six
 *    digits is not possible; it also counts against the second-factor budget (`LoginGuard.secondFactorKey`) that only a correct code clears, so
 *    confirming the password again, changing it or signing in cannot renew the guesses;
 *  - a wrong, an expired and a replayed code answer with exactly the same error, and nothing about the code is ever logged.
 */
export const wrongCode = () => new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });

export interface VerifiedStep {
  userId: string;
  /** The matched authenticator time step. Not yet spent: the transaction that moves the money claims it. */
  step: number;
}

/** Throws unless `code` is the user's current authenticator code and has not been used. Does NOT spend it. */
export async function verifyFreshCode(
  ctx: Ctx,
  user: Pick<UserRow, 'id' | 'email'>,
  accountId: string,
  code: string | undefined,
): Promise<VerifiedStep> {
  const guard = new LoginGuard(ctx.db);
  const key = LoginGuard.key(user.email);
  const codeKey = LoginGuard.secondFactorKey(user.id);
  await guard.assertNotLocked(key);
  await guard.assertNotLocked(codeKey); // wrong codes of ANY surface (not wiped by typing the password again)
  // Per-account attempt budget on top of the per-IP route limit: an attacker with several IPs and one stolen session still gets few tries.
  if (!(await guard.throttle('withdrawal', accountId, 20, 3_600_000)))
    throw new AppError('rate_limited', 'Too many withdrawal attempts. Please wait a while and try again.', 429, undefined, {
      'retry-after': '600',
    });
  if (code === undefined)
    throw new AppError('validation_error', 'Enter the 6-digit code from your authenticator app.', 400, {
      totpCode: 'Enter the 6-digit code',
    });
  const u = await ctx.db.one<Pick<UserRow, 'mfa_secret_enc' | 'mfa_last_step' | 'mfa_enabled_at'>>(
    'SELECT mfa_secret_enc, mfa_last_step, mfa_enabled_at FROM users WHERE id = ?',
    user.id,
  );
  const step =
    u?.mfa_enabled_at && u.mfa_secret_enc
      ? checkTotp(decryptField(ctx.env.encryptionKey, u.mfa_secret_enc, `user:${user.id}:mfa`), code, u.mfa_last_step)
      : null;
  if (step === null) {
    await guard.fail(key); // a wrong code counts against the same throttle as signing in
    await guard.fail(codeKey); // …and against the second-factor budget that a password cannot renew
    throw wrongCode();
  }
  await guard.reset(codeKey);
  return { userId: user.id, step };
}
