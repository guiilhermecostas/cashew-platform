import { PAYOUT_REQUEST_TTL_MINUTES } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * E-mails about payout (bank) accounts. Same branded shell as the sign-up code (Caju logo, Cash.ew wordmark, inline-styled table layout), HTML + text.
 * They name the currency and the LAST FOUR digits only (the masked label): an account number never appears in a message.
 */
const sign = '\n\n— The Cash.ew team\nIf you did not expect this email, you can ignore it.';
const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const box = (rows: Array<[string, string]>) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 14px;font-size:13px;color:#737373;">${esc(k)}</td><td align="right" style="padding:8px 14px;font-size:14px;font-weight:600;color:#171717;">${esc(v)}</td></tr>`,
    )
    .join('')}</table>`;

export interface PayoutAccountInfo {
  currency: 'USD' | 'EUR';
  /** Masked label, e.g. "Account •••• 6789" or "IBAN •••• 3000". */
  label: string;
}

/** The 6-digit code that confirms adding a payout account. The code is in the subject too, so it is readable from a notification. */
export const payoutAccountCodeMail = (
  to: string,
  name: string,
  code: string,
  origin: string,
  info: PayoutAccountInfo,
  at: Date = new Date(),
): MailMessage => ({
  kind: 'payout_account_code',
  to,
  subject: `${code} is your Cash.ew payout account code`,
  text: `Hi ${name},\n\nYou asked to add a ${info.currency} payout account (${info.label}) on ${utc(at)}.\n\nYour confirmation code is:\n\n${code}\n\nEnter it, together with the code from your authenticator app, to submit the account for review. It expires in ${PAYOUT_REQUEST_TTL_MINUTES} minutes and can only be used once.\n\nIf this was not you, do not share this code and change your password right away: someone may be trying to redirect your payouts.${sign}`,
  html: shell(
    origin,
    'Your Cash.ew payout account code',
    `${h('Confirm your new payout account')}
      ${p(`Hi ${esc(name)}, you asked to add a payout account. Enter this code, together with the code from your authenticator app, to submit it for review.`, '16px')}
      ${box([
        ['Account', `${info.currency} · ${info.label}`],
        ['Requested', utc(at)],
      ])}
      <p style="margin:0 0 20px;text-align:center;"><span style="display:inline-block;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:14px 22px;font:700 32px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:0.28em;color:#171717;">${esc(code)}</span></p>
      ${p(`The code expires in ${PAYOUT_REQUEST_TTL_MINUTES} minutes and works once.`)}
      ${p('<b>If this was not you</b>, do not share the code and change your password right away: someone may be trying to redirect your payouts.', '0')}`,
  ),
});

/** Sent once both codes were verified: the account now waits for the manual review. */
export const payoutAccountReceivedMail = (to: string, name: string, origin: string, info: PayoutAccountInfo): MailMessage => ({
  kind: 'payout_account_received',
  to,
  subject: `We received your ${info.currency} payout account`,
  text: `Hi ${name},\n\nYour ${info.currency} payout account (${info.label}) was submitted and is now in review. Payouts can only go to an account once it is approved; we will email you as soon as there is a decision. Until then your existing payouts are not affected.\n\nIf you did not do this, change your password immediately and contact support.${sign}`,
  html: shell(
    origin,
    'Payout account received',
    `${h('Your payout account is in review')}
      ${p(`Hi ${esc(name)}, we received your new payout account. Live payouts can only be sent to an account once it is approved, and approval is a manual check.`, '16px')}
      ${box([
        ['Account', `${info.currency} · ${info.label}`],
        ['Status', 'In review'],
      ])}
      ${p('We will email you as soon as there is a decision.')}
      ${p('<b>If you did not do this</b>, change your password immediately and contact support.', '0')}`,
  ),
});

/** The review decision. A reason is shown for a rejection. */
export const payoutAccountDecisionMail = (
  to: string,
  name: string,
  origin: string,
  info: PayoutAccountInfo,
  decision: { approved: true } | { approved: false; reason: string },
): MailMessage => ({
  kind: 'payout_account_decision',
  to,
  subject: decision.approved ? `Your ${info.currency} payout account is approved` : `Your ${info.currency} payout account was not approved`,
  text: decision.approved
    ? `Hi ${name},\n\nYour ${info.currency} payout account (${info.label}) is approved. Live ${info.currency} payouts will now go to it.${sign}`
    : `Hi ${name},\n\nWe could not approve your ${info.currency} payout account (${info.label}): ${decision.reason}\n\nYou can add a different account from Settings > Payouts.${sign}`,
  html: shell(
    origin,
    decision.approved ? 'Payout account approved' : 'Payout account not approved',
    decision.approved
      ? `${h('Your payout account is approved')}
        ${p(`Hi ${esc(name)}, live ${info.currency} payouts will now go to this account.`, '16px')}
        ${box([
          ['Account', `${info.currency} · ${info.label}`],
          ['Status', 'Approved'],
        ])}`
      : `${h('Your payout account was not approved')}
        ${p(`Hi ${esc(name)}, we could not approve this payout account.`, '16px')}
        ${box([
          ['Account', `${info.currency} · ${info.label}`],
          ['Status', 'Not approved'],
        ])}
        ${p(`<b>Reason:</b> ${esc(decision.reason)}`)}
        ${p('You can add a different account from Settings &gt; Payouts.', '0')}`,
  ),
});

/** Sent when an account is removed (after the authenticator code and password were checked). */
export const payoutAccountRemovedMail = (
  to: string,
  name: string,
  origin: string,
  info: PayoutAccountInfo,
  at: Date = new Date(),
): MailMessage => ({
  kind: 'payout_account_removed',
  to,
  subject: `Your ${info.currency} payout account was removed`,
  text: `Hi ${name},\n\nThe ${info.currency} payout account (${info.label}) was removed on ${utc(at)}. New live ${info.currency} payouts are not possible until you add and get a new account approved.\n\nIf this was not you, change your password immediately and contact support.${sign}`,
  html: shell(
    origin,
    'Payout account removed',
    `${h('A payout account was removed')}
      ${p(`Hi ${esc(name)}, this payout account was removed from your Cash.ew account.`, '16px')}
      ${box([
        ['Account', `${info.currency} · ${info.label}`],
        ['Removed', utc(at)],
      ])}
      ${p('New live payouts in this currency are not possible until you add a new account and it is approved.')}
      ${p('<b>If this was not you</b>, change your password immediately and contact support.', '0')}`,
  ),
});
