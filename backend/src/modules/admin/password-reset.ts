import { TOKEN_TTL, EmailTokens, LoginGuard } from '../auth/service.js';
import type { AdminPasswordResetSentDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { maskEmail } from '../../lib/mailbox.js';
import { resetPasswordMail } from '../../lib/mail-templates.js';
import { ACCOUNT_ID, USER_ID } from './query.js';

/** At most this many reset e-mails per person per hour: a button that mails someone must not become a way to flood their inbox. */
const MAX_PER_HOUR = 3;

interface UserRow {
  id: string;
  email: string;
  first_name: string;
  disabled_at: string | null;
}

/**
 * "Send a password reset" from the console (ADR-0035): the same single-use link a person gets from "Forgot your password?" (30 minutes, the earlier
 * unused one stops working), queued for the address ON FILE. What this deliberately does NOT do: the staff member never receives the link or a
 * password, nobody is signed out, and nothing changes until the person opens the link and chooses a new password (which signs out every device, as
 * always). The user must belong to the account in the path, so an id from another merchant is a plain "not found".
 * The audit entry carries the staff id and the person's id: no e-mail address, no token.
 * `mailer.send` queues the message and delivery happens in the background: the answer means "queued for this address", not "delivered".
 */
export async function sendPasswordReset(
  ctx: Ctx,
  actor: { id: string; ip: string | null; userAgent: string | null },
  accountId: string,
  userId: string,
): Promise<AdminPasswordResetSentDto> {
  if (!ACCOUNT_ID.test(accountId) || !USER_ID.test(userId)) throw Errors.notFound('Person not found.');
  const { db } = ctx;
  const user = await db.one<UserRow>(
    'SELECT id, email, first_name, disabled_at FROM users WHERE id = ? AND account_id = ?',
    userId,
    accountId,
  );
  if (!user) throw Errors.notFound('Person not found.');
  if (user.disabled_at) throw new AppError('conflict', 'This person was removed from the team and cannot sign in.', 409);

  if (!(await new LoginGuard(db).throttle('admin-reset', user.id, MAX_PER_HOUR, 3_600_000)))
    throw new AppError(
      'rate_limited',
      'A reset e-mail was already sent to this person several times in the last hour. Ask them to check the inbox and the spam folder, then try again later.',
      429,
    );

  const token = await new EmailTokens(db).issue(user.id, 'reset_password');
  const link = `${ctx.env.origins[0]}/reset-password#token=${encodeURIComponent(token)}`;
  const audited = { accountId, ip: actor.ip, userAgent: actor.userAgent };
  try {
    await ctx.mailer.send(resetPasswordMail(user.email, user.first_name, link));
  } catch (e) {
    ctx.log.warn({ e }, 'password reset mail from the console was refused');
    await ctx.audit.record('admin.user.password_reset_failed', audited, { staffId: actor.id, userId: user.id });
    throw new AppError('service_busy', 'The e-mail could not be queued. Nothing was changed. Try again in a moment.', 503);
  }
  await ctx.audit.record('admin.user.password_reset_sent', audited, { staffId: actor.id, userId: user.id });
  return { userId: user.id, sentTo: maskEmail(user.email), expiresInMinutes: Math.round(TOKEN_TTL.reset_password / 60_000) };
}
