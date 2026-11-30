import { BRAND, SUPPORT_EMAIL } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * E-mails about a blocked / unblocked account (ADR-0016). Plain on purpose: what stops working, who to write to. The staff's internal reason and
 * the name of the person who decided are NEVER part of a message. Same branded shell as the other transactional mails.
 */
const sign = '\n\n— The Cash.ew team';
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const support = `<a href="mailto:${SUPPORT_EMAIL}" style="color:${BRAND.textOnLight};">${SUPPORT_EMAIL}</a>`;

export const accountBlockedMail = (to: string, name: string, origin: string): MailMessage => ({
  kind: 'account_blocked',
  to,
  subject: 'Your Cash.ew account is blocked',
  text: `Hi ${name},\n\nYour Cash.ew account is blocked. You cannot request payouts or create payments, and the payments API is disabled for this account. You can still sign in and see your balances and payments.\n\nIf you have questions or need support, contact ${SUPPORT_EMAIL}.${sign}`,
  html: shell(
    origin,
    'Your account is blocked',
    `${h('Your account is blocked')}
      ${p(`Hi ${esc(name)}, your Cash.ew account is blocked. You cannot request payouts or create payments, and the payments API is disabled for this account.`, '16px')}
      ${p('You can still sign in and see your balances and payments.')}
      ${p(`If you have questions or need support, contact ${support}.`, '0')}`,
  ),
});

export const accountUnblockedMail = (to: string, name: string, origin: string): MailMessage => ({
  kind: 'account_unblocked',
  to,
  subject: 'Your Cash.ew account is active again',
  text: `Hi ${name},\n\nYour Cash.ew account is active again. Payouts, payments and the payments API work as before.\n\nIf you have questions, contact ${SUPPORT_EMAIL}.${sign}`,
  html: shell(
    origin,
    'Your account is active again',
    `${h('Your account is active again')}
      ${p(`Hi ${esc(name)}, payouts, payments and the payments API work as before.`, '16px')}
      ${p(`If you have questions, contact ${support}.`, '0')}`,
  ),
});
