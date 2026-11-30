import { BRAND, formatMoney, type Currency, type Mode } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The e-mails about chargebacks (ADR-0029). Plain and factual; no card data, no customer details (the dashboard has them behind the sign-in), and no
 * link with a secret: the link only opens the Chargebacks page.
 */
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const when = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
const button = (href: string, label: string) =>
  `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;"><tr><td style="background:${BRAND.fill};border-radius:8px;"><a href="${esc(href)}" style="display:inline-block;padding:11px 20px;font:600 15px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;text-decoration:none;">${esc(label)}</a></td></tr></table>`;
const test = (mode: Mode) => (mode === 'test' ? ' (test mode)' : '');

export const chargebackOpenedMail = (
  to: string,
  name: string,
  origin: string,
  d: { amount: number; currency: Currency; respondBy: string; mode: Mode },
): MailMessage => {
  const link = `${origin}/chargebacks`;
  const money = formatMoney(d.amount, d.currency);
  return {
    kind: 'chargeback_opened',
    to,
    subject: `A payment of ${money} was disputed: your answer is needed${test(d.mode)}`,
    text: `Hi ${name},\n\nA customer disputed a payment of ${money}${test(d.mode)}. The amount was taken from your balance while the dispute is open.\n\nPlease answer it before ${when(d.respondBy)}: explain why it should be reversed, or accept it. Every chargeback must be answered.\n\nOpen Chargebacks:\n${link}\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'A payment was disputed',
      `${h('A payment was disputed')}
      ${p(`Hi ${esc(name)}, a customer disputed a payment of <b>${esc(money)}</b>${esc(test(d.mode))}. The amount was taken from your balance while the dispute is open.`)}
      ${p(`Please answer it before <b>${esc(when(d.respondBy))}</b>: explain why it should be reversed, or accept it. Every chargeback must be answered.`, '16px')}
      ${button(link, 'Open Chargebacks')}`,
    ),
    links: [link],
  };
};

export const chargebackResolvedMail = (
  to: string,
  name: string,
  origin: string,
  d: { amount: number; currency: Currency; outcome: 'won' | 'lost'; mode: Mode },
): MailMessage => {
  const link = `${origin}/chargebacks`;
  const money = formatMoney(d.amount, d.currency);
  const won = d.outcome === 'won';
  return {
    kind: 'chargeback_resolved',
    to,
    subject: won ? `Chargeback won: ${money} returned${test(d.mode)}` : `Chargeback lost: ${money} stays debited${test(d.mode)}`,
    text: `Hi ${name},\n\n${won ? `The chargeback of ${money}${test(d.mode)} was decided in your favour. The amount is back in your balance.` : `The chargeback of ${money}${test(d.mode)} was decided against you. The amount stays debited from your balance.`}\n\nSee the details:\n${link}\n\n— The Cash.ew team`,
    html: shell(
      origin,
      won ? 'Chargeback won' : 'Chargeback lost',
      `${h(won ? 'Chargeback won' : 'Chargeback lost')}
      ${p(`Hi ${esc(name)}, ${won ? `the chargeback of <b>${esc(money)}</b>${esc(test(d.mode))} was decided in your favour. The amount is back in your balance.` : `the chargeback of <b>${esc(money)}</b>${esc(test(d.mode))} was decided against you. The amount stays debited from your balance.`}`, '16px')}
      ${button(link, 'See the details')}`,
    ),
    links: [link],
  };
};
