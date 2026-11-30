import { BRAND, PAYOUT_REQUEST_TTL_MINUTES } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * E-mails about payout accounts (USDT wallets). Same branded shell as the sign-up code (Caju logo, Cash.ew wordmark, inline-styled table layout), HTML + text.
 * They show the network and the masked address only (first 6 and last 4 characters): a full wallet address never appears in a message.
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
  /** Masked label with the network, e.g. "Tron (TRC20) · TXyz12…9aBc". */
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
  subject: `${code} is your Cash.ew payout wallet code`,
  text: `Hi ${name},\n\nYou asked to add a payout wallet (${info.label}) on ${utc(at)}.\n\nYour confirmation code is:\n\n${code}\n\nEnter it, together with the code from your authenticator app, to submit the wallet for review. It expires in ${PAYOUT_REQUEST_TTL_MINUTES} minutes and can only be used once.\n\nIf this was not you, do not share this code and change your password right away: someone may be trying to redirect your withdrawals.${sign}`,
  html: shell(
    origin,
    'Your Cash.ew payout wallet code',
    `${h('Confirm your new payout wallet')}
      ${p(`Hi ${esc(name)}, you asked to add a payout wallet. Enter this code, together with the code from your authenticator app, to submit it for review.`, '16px')}
      ${box([
        ['Wallet', info.label],
        ['Requested', utc(at)],
      ])}
      <p style="margin:0 0 20px;text-align:center;"><span style="display:inline-block;background:${BRAND.soft};border:1px solid #fed7aa;border-radius:10px;padding:14px 22px;font:700 32px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:0.28em;color:#171717;">${esc(code)}</span></p>
      ${p(`The code expires in ${PAYOUT_REQUEST_TTL_MINUTES} minutes and works once.`)}
      ${p('<b>If this was not you</b>, do not share the code and change your password right away: someone may be trying to redirect your withdrawals.', '0')}`,
  ),
});

/** Sent once both codes were verified: the account now waits for the manual review. */
export const payoutAccountReceivedMail = (to: string, name: string, origin: string, info: PayoutAccountInfo): MailMessage => ({
  kind: 'payout_account_received',
  to,
  subject: 'We received your payout wallet',
  text: `Hi ${name},\n\nYour payout wallet (${info.label}) was submitted and is now in review. Live withdrawals can only go to a wallet once it is approved; we will email you as soon as there is a decision. Until then your other wallets and withdrawals are not affected.\n\nIf you did not do this, change your password immediately and contact support.${sign}`,
  html: shell(
    origin,
    'Payout wallet received',
    `${h('Your payout wallet is in review')}
      ${p(`Hi ${esc(name)}, we received your new payout wallet. Live withdrawals can only be sent to a wallet once it is approved, and approval is a manual check.`, '16px')}
      ${box([
        ['Wallet', info.label],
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
  subject: decision.approved ? 'Your payout wallet is approved' : 'Your payout wallet was not approved',
  text: decision.approved
    ? `Hi ${name},\n\nYour payout wallet (${info.label}) is approved. Live withdrawals can now go to it.${sign}`
    : `Hi ${name},\n\nWe could not approve your payout wallet (${info.label}): ${decision.reason}\n\nYou can add a different wallet from Settings > Payouts.${sign}`,
  html: shell(
    origin,
    decision.approved ? 'Payout wallet approved' : 'Payout wallet not approved',
    decision.approved
      ? `${h('Your payout wallet is approved')}
        ${p(`Hi ${esc(name)}, live withdrawals can now go to this wallet.`, '16px')}
        ${box([
          ['Wallet', info.label],
          ['Status', 'Approved'],
        ])}`
      : `${h('Your payout wallet was not approved')}
        ${p(`Hi ${esc(name)}, we could not approve this payout wallet.`, '16px')}
        ${box([
          ['Wallet', info.label],
          ['Status', 'Not approved'],
        ])}
        ${p(`<b>Reason:</b> ${esc(decision.reason)}`)}
        ${p('You can add a different wallet from Settings &gt; Payouts.', '0')}`,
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
  subject: 'Your payout wallet was removed',
  text: `Hi ${name},\n\nThe payout wallet (${info.label}) was removed on ${utc(at)}. Live withdrawals to it are not possible any more; add a wallet and get it approved to withdraw again.\n\nIf this was not you, change your password immediately and contact support.${sign}`,
  html: shell(
    origin,
    'Payout wallet removed',
    `${h('A payout wallet was removed')}
      ${p(`Hi ${esc(name)}, this payout wallet was removed from your Cash.ew account.`, '16px')}
      ${box([
        ['Wallet', info.label],
        ['Removed', utc(at)],
      ])}
      ${p('Live withdrawals are not possible until you add a wallet and it is approved.')}
      ${p('<b>If this was not you</b>, change your password immediately and contact support.', '0')}`,
  ),
});
