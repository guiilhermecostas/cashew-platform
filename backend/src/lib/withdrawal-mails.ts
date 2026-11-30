import { BRAND, SUPPORT_EMAIL, formatWithdrawalAmount, type Currency, type PayoutDto } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * E-mails about a withdrawal (ADR-0017): requested, canceled, paid, failed. Every one goes to every user of the account and says the same plain things:
 * what, how much, where (the MASKED wallet), when (UTC), and what to do if it was not them. A full wallet address, a transaction secret or a code
 * never appears; the IP address of the request is shown as it is (no location is guessed). Same branded shell as the other transactional mails.
 */
const sign = '\n\n— The Cash.ew team';
const utc = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const box = (rows: Array<[string, string]>) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 14px;font-size:13px;color:#737373;">${esc(k)}</td><td align="right" style="padding:8px 14px;font-size:14px;font-weight:600;color:#171717;">${esc(v)}</td></tr>`,
    )
    .join('')}</table>`;
const support = `<a href="mailto:${SUPPORT_EMAIL}" style="color:${BRAND.textOnLight};">${SUPPORT_EMAIL}</a>`;
const notYou = `If this was not you, change your password right away and contact ${SUPPORT_EMAIL}.`;
const notYouHtml = `<b>If this was not you</b>, change your password right away and contact ${support}.`;

const usdt = (cents: number) => `${(cents / 100).toFixed(2)} USDT`;
const isPix = (w: PayoutDto) => w.rail === 'pix';
/** What the person receives, in the words of the rail: USDT cents, or (Pix) reais. */
const receives = (w: PayoutDto) => (isPix(w) ? formatWithdrawalAmount(w.netAmount ?? 0, 'BRL') : usdt(w.usdtAmount));
const rows = (w: PayoutDto, extra: Array<[string, string]> = []): Array<[string, string]> =>
  isPix(w)
    ? [
        ['Amount debited', formatWithdrawalAmount(w.amount, 'BRL')],
        ['Fee', formatWithdrawalAmount(w.fee, 'BRL')],
        ['Recipient receives', receives(w)],
        ['Pix key', w.destination],
        ...extra,
      ]
    : [
        ['Amount', formatWithdrawalAmount(w.amount, w.currency as Currency)],
        ['Fee', formatWithdrawalAmount(w.fee, 'USD')],
        ['You receive', usdt(w.usdtAmount)],
        ['Wallet', w.destination],
        ...extra,
      ];
const lines = (w: PayoutDto, extra: string[] = []) =>
  (isPix(w)
    ? [
        `Amount debited: ${formatWithdrawalAmount(w.amount, 'BRL')}`,
        `Fee: ${formatWithdrawalAmount(w.fee, 'BRL')}`,
        `Recipient receives: ${receives(w)}`,
        `Pix key: ${w.destination}`,
      ]
    : [
        `Amount: ${formatWithdrawalAmount(w.amount, w.currency as Currency)}`,
        `Fee: ${formatWithdrawalAmount(w.fee, 'USD')}`,
        `You receive: ${usdt(w.usdtAmount)}`,
        `Wallet: ${w.destination}`,
      ]
  )
    .concat(extra)
    .join('\n');

/** The proof of payment, in the words of the rail: the transaction hash (USDT) or the bank's end-to-end id (Pix). */
const proofLines = (w: PayoutDto): string[] =>
  isPix(w) ? (w.endToEndId ? [`End-to-end id: ${w.endToEndId}`] : []) : w.txHash ? [`Transaction: ${w.txHash}`] : [];
const proofRows = (w: PayoutDto): Array<[string, string]> =>
  isPix(w) ? (w.endToEndId ? [['End-to-end id', w.endToEndId]] : []) : w.txHash ? [['Transaction', w.txHash]] : [];

export interface WithdrawalMailContext {
  /** The IP address the request came from (requested / canceled by the merchant); omitted when staff acted. */
  ip?: string | null;
  at: string;
}

export const withdrawalRequestedMail = (to: string, name: string, origin: string, w: PayoutDto, c: WithdrawalMailContext): MailMessage => ({
  kind: 'withdrawal_requested',
  to,
  subject: `Withdrawal requested: ${formatWithdrawalAmount(w.amount, w.currency as Currency)}`,
  text: `Hi ${name},\n\nA withdrawal was requested on your Cash.ew account on ${utc(c.at)}${c.ip ? ` from IP address ${c.ip}` : ''}.\n\n${lines(w)}\n\n${isPix(w) && w.awaitingApproval ? 'It is large, so it first has to be approved by our team. ' : ''}We will send it as soon as it has been processed; you can cancel it from Balances while it is still pending.\n\n${notYou}${sign}`,
  html: shell(
    origin,
    'Withdrawal requested',
    `${h('A withdrawal was requested')}
      ${p(`Hi ${esc(name)}, a withdrawal was requested on your account.`, '16px')}
      ${box(rows(w, [['Requested', utc(c.at)], ...(c.ip ? ([['IP address', c.ip]] as Array<[string, string]>) : [])]))}
      ${p('You can cancel it from Balances while it is still pending.')}
      ${p(notYouHtml, '0')}`,
  ),
});

export const withdrawalCanceledMail = (to: string, name: string, origin: string, w: PayoutDto, c: WithdrawalMailContext): MailMessage => ({
  kind: 'withdrawal_canceled',
  to,
  subject: 'Your withdrawal was canceled',
  text: `Hi ${name},\n\nA withdrawal was canceled on ${utc(c.at)}${c.ip ? ` from IP address ${c.ip}` : ''}. The full amount is back in your balance.\n\n${lines(w)}\n\n${notYou}${sign}`,
  html: shell(
    origin,
    'Withdrawal canceled',
    `${h('Your withdrawal was canceled')}
      ${p(`Hi ${esc(name)}, the full amount is back in your balance.`, '16px')}
      ${box(rows(w, [['Canceled', utc(c.at)], ...(c.ip ? ([['IP address', c.ip]] as Array<[string, string]>) : [])]))}
      ${p(notYouHtml, '0')}`,
  ),
});

export const withdrawalPaidMail = (to: string, name: string, origin: string, w: PayoutDto, c: WithdrawalMailContext): MailMessage => ({
  kind: 'withdrawal_paid',
  to,
  subject: `Your withdrawal was sent: ${receives(w)}`,
  text: `Hi ${name},\n\nYour withdrawal was sent on ${utc(c.at)}.\n\n${lines(w, proofLines(w))}\n\nIf you did not request this withdrawal, contact ${SUPPORT_EMAIL} right away.${sign}`,
  html: shell(
    origin,
    'Withdrawal sent',
    `${h('Your withdrawal was sent')}
      ${p(isPix(w) ? `Hi ${esc(name)}, the money is on its way to the Pix key.` : `Hi ${esc(name)}, the USDT is on its way to your wallet.`, '16px')}
      ${box(rows(w, [...proofRows(w), ['Sent', utc(c.at)]]))}
      ${p(`If you did not request this withdrawal, contact ${support} right away.`, '0')}`,
  ),
});

export const withdrawalFailedMail = (to: string, name: string, origin: string, w: PayoutDto, c: WithdrawalMailContext): MailMessage => ({
  kind: 'withdrawal_failed',
  to,
  subject: 'Your withdrawal could not be sent',
  text: `Hi ${name},\n\nWe could not send your withdrawal${w.failureReason ? `: ${w.failureReason}` : '.'}\n\nThe full amount, fee included, is back in your balance.\n\n${lines(w)}\n\nIf you have questions, contact ${SUPPORT_EMAIL}.${sign}`,
  html: shell(
    origin,
    'Withdrawal not sent',
    `${h('Your withdrawal could not be sent')}
      ${p(`Hi ${esc(name)}, we could not send this withdrawal. The full amount, fee included, is back in your balance.`, '16px')}
      ${box(rows(w, [['Time', utc(c.at)]]))}
      ${w.failureReason ? p(`<b>Reason:</b> ${esc(w.failureReason)}`) : ''}
      ${p(`If you have questions, contact ${support}.`, '0')}`,
  ),
});

/**
 * PIX OUT was switched on or off (ADR-0034): sent to every person who can see the account's money, whoever did it. It says what changed, who (Cash.ew staff or the
 * owner), when and from where, and what to do if it was not expected. Nothing secret: no key, no code.
 */
export interface PixOutMailContext {
  by: 'staff' | 'owner';
  enabled: boolean;
  at: string;
  ip?: string | null;
}
export const pixOutSwitchedMail = (to: string, name: string, origin: string, c: PixOutMailContext): MailMessage => {
  const what = c.enabled
    ? c.by === 'staff'
      ? 'Cash.ew allowed PIX OUT on your account. It stays off until the account owner switches it on in Settings.'
      : 'PIX OUT was switched ON in Settings. Your servers can now request Pix withdrawals with an API key that has the PIX OUT permission, after a short waiting period.'
    : c.by === 'staff'
      ? 'Cash.ew switched PIX OUT OFF on your account. No Pix withdrawal can be requested through the API.'
      : 'PIX OUT was switched OFF in Settings. No Pix withdrawal can be requested through the API.';
  const subject = c.enabled
    ? c.by === 'staff'
      ? 'PIX OUT is available on your account'
      : 'PIX OUT was switched on'
    : 'PIX OUT was switched off';
  return {
    kind: 'pix_out_switched',
    to,
    subject,
    text: `Hi ${name},\n\n${what}\n\nWhen: ${utc(c.at)}${c.ip ? `\nIP address: ${c.ip}` : ''}\n\n${c.enabled ? notYou : `If this was not expected, contact ${SUPPORT_EMAIL}.`}${sign}`,
    html: shell(
      origin,
      subject,
      `${h(subject)}
      ${p(`Hi ${esc(name)}, ${esc(what)}`, '16px')}
      ${box([['When', utc(c.at)], ...(c.ip ? ([['IP address', c.ip]] as Array<[string, string]>) : [])])}
      ${p(c.enabled ? notYouHtml : `If this was not expected, contact ${support}.`, '0')}`,
    ),
  };
};
