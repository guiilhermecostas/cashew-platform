import { BRAND, RESET_TTL_HOURS } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The e-mails of a reset of a staff member's sign-in (ADR-0041). Plain and factual. The first one carries the link (its secret lives in the #fragment:
 * the browser never sends it to a server); the notice after the reset carries no link and no secret, and says what to do if it was not expected.
 */
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const when = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');

export const staffResetMail = (
  to: string,
  name: string,
  origin: string,
  d: { link: string; requestedByName: string; expiresAt: string },
): MailMessage => ({
  kind: 'staff_reset',
  to,
  subject: 'Set up your Cash.ew staff sign-in again',
  text: `Hello ${name},\n\n${d.requestedByName} reset your sign-in to the Cash.ew staff console. Your old password and authenticator no longer work.\n\nChoose a new password and set up your authenticator app again (it needs a phone):\n${d.link}\n\nThe link works once and expires in ${RESET_TTL_HOURS} hours (${when(d.expiresAt)}). If you did not ask for this, tell ${d.requestedByName} or another administrator: until the link is used you cannot sign in, and anyone who has this message could use it.\n\n— The Cash.ew team`,
  html: shell(
    origin,
    'Staff sign-in reset',
    `${h('Set up your sign-in again')}
      ${p(`Hi ${esc(name)}, <b>${esc(d.requestedByName)}</b> reset your sign-in to the Cash.ew staff console. Your old password and authenticator no longer work.`, '8px')}
      ${p('It takes two minutes: you choose a new password and set up your authenticator app again on your phone.', '16px')}
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;"><tr><td style="background:${BRAND.fill};border-radius:8px;"><a href="${esc(d.link)}" style="display:inline-block;padding:11px 20px;font:600 15px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;text-decoration:none;">Set up my sign-in</a></td></tr></table>
      ${p(`The link works once and expires in ${RESET_TTL_HOURS} hours (${esc(when(d.expiresAt))}). If you did not ask for this, tell ${esc(d.requestedByName)} or another administrator: until the link is used you cannot sign in, and anyone who has this message could use it.`, '0')}`,
  ),
  links: [d.link],
});

/** Sent to the member and to whoever started the reset once it is completed: no link, nothing secret. */
export const staffResetDoneMail = (
  to: string,
  recipientName: string,
  origin: string,
  d: { memberName: string; memberEmail: string; at: string; ownSignIn: boolean },
): MailMessage => ({
  kind: 'staff_reset_done',
  to,
  subject: d.ownSignIn ? 'Your Cash.ew staff sign-in was changed' : `${d.memberName} set up their staff sign-in again`,
  text: `Hi ${recipientName},\n\n${d.ownSignIn ? 'Your' : `${d.memberName}'s (${d.memberEmail})`} password and authenticator for the Cash.ew staff console were replaced at ${when(d.at)}, using the link from a reset.\n\nIf this was not ${d.ownSignIn ? 'you' : 'expected'}, ${d.ownSignIn ? 'tell an administrator now' : 'sign in to the staff console, open Team and disable the account'}, then review the audit log.\n\n— The Cash.ew team`,
  html: shell(
    origin,
    'Staff sign-in changed',
    `${h(d.ownSignIn ? 'Your sign-in was changed' : 'A staff sign-in was set up again')}
      ${p(`Hi ${esc(recipientName)}, ${d.ownSignIn ? 'your' : `<b>${esc(d.memberName)}</b>'s (${esc(d.memberEmail)})`} password and authenticator for the staff console were replaced at ${esc(when(d.at))}, using the link from a reset.`, '8px')}
      ${p(`If this was not ${d.ownSignIn ? 'you' : 'expected'}, ${d.ownSignIn ? 'tell an administrator now' : 'sign in to the staff console, open Team and disable the account'}, then review the audit log.`, '0')}`,
  ),
});
