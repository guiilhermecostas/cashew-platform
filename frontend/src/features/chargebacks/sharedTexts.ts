import {
  CHARGEBACK_EVENT_TYPES,
  CHARGEBACK_REASONS,
  CHARGEBACK_SOURCES,
  CHARGEBACK_STATUSES,
  type ChargebackEventDto,
  type ChargebackReason,
  type ChargebackSource,
  type ChargebackStatus,
  type Currency,
} from '@cashew/shared';
import { msg, t } from '../../i18n';
import { money } from '../../lib/format';

/**
 * The words of the chargeback screens that come from CODES in `shared` or from the server (reasons, statuses, sources, history entries). The English
 * text is marked with msg() here and translated where it is shown. `sharedTexts.test.ts` fails when `shared` gains a value that is missing here.
 */
export const REASON_TEXT: Record<ChargebackReason, string> = {
  fraudulent: msg('Fraudulent'),
  unrecognized: msg('Unrecognized'),
  product_not_received: msg('Product not received'),
  product_unacceptable: msg('Product not as described'),
  duplicate: msg('Duplicate charge'),
  subscription_canceled: msg('Subscription canceled'),
  credit_not_processed: msg('Credit not processed'),
  general: msg('General'),
};
export const reasonLabel = (r: ChargebackReason): string => t(REASON_TEXT[r]);

/** What the reason usually means, in one plain sentence, so the answer can address it. */
export const REASON_HELP: Record<ChargebackReason, string> = {
  fraudulent: msg('The cardholder says they did not make or authorise this payment.'),
  unrecognized: msg('The cardholder does not recognise this charge on their statement.'),
  product_not_received: msg('The cardholder says they never received the product or service.'),
  product_unacceptable: msg('The cardholder says what they received was not as described or was defective.'),
  duplicate: msg('The cardholder says they were charged more than once for the same purchase.'),
  subscription_canceled: msg('The cardholder says they canceled a subscription and was charged anyway.'),
  credit_not_processed: msg('The cardholder says a refund or credit they were promised never arrived.'),
  general: msg('The cardholder disputed this payment without a more specific reason.'),
};

export const STATUS_TEXT: Record<ChargebackStatus, string> = {
  needs_response: msg('Needs your response'),
  under_review: msg('Under review'),
  won: msg('Won'),
  lost: msg('Lost'),
};
export const statusLabel = (s: ChargebackStatus): string => t(STATUS_TEXT[s]);

export const SOURCE_TEXT: Record<ChargebackSource, string> = {
  provider: msg('Reported by the payment provider'),
  staff: msg('Registered by our team'),
  simulation: msg('Simulated (test mode)'),
};
export const sourceLabel = (s: ChargebackSource): string => t(SOURCE_TEXT[s]);

/** The types of history entry (the sentence itself is written by {@link eventText}). */
export const EVENT_TYPES: readonly string[] = CHARGEBACK_EVENT_TYPES;

type Ctx = { currency: Currency };
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** One sentence for one entry of the history, in the language of the screen. Unknown data never breaks it. */
export function eventText(e: Pick<ChargebackEventDto, 'type' | 'data'>, ctx: Ctx): string {
  const d = e.data;
  switch (e.type) {
    case 'opened': {
      const reason = CHARGEBACK_REASONS.includes(str(d.reason) as ChargebackReason)
        ? reasonLabel(str(d.reason) as ChargebackReason)
        : reasonLabel('general');
      const source = str(d.source);
      if (source === 'simulation') return t('A test chargeback was simulated: {reason}.', { reason });
      if (source === 'staff') return t('Our team registered a chargeback: {reason}.', { reason });
      return t('The cardholder’s bank opened a chargeback: {reason}.', { reason });
    }
    case 'funds_debited':
      return t('{amount} was taken from your balance.', { amount: money(num(d.amount), ctx.currency) });
    case 'responded': {
      const late = num(d.late) === 1;
      if (str(d.kind) === 'accept') return late ? t('The chargeback was accepted after the deadline.') : t('The chargeback was accepted.');
      return late ? t('The chargeback was contested after the deadline.') : t('The chargeback was contested.');
    }
    case 'response_updated':
      return str(d.kind) === 'accept'
        ? t('The answer was updated: the chargeback is now accepted.')
        : t('The answer was updated: the chargeback is now contested.');
    case 'status_changed':
      if (str(d.to) === 'won') return t('Decided in your favour.');
      if (str(d.to) === 'lost') return t('Decided against you.');
      return t('The status changed to {status}.', {
        status: CHARGEBACK_STATUSES.includes(str(d.to) as ChargebackStatus) ? statusLabel(str(d.to) as ChargebackStatus) : str(d.to),
      });
    case 'funds_returned':
      return t('{amount} was returned to your balance.', { amount: money(num(d.amount), ctx.currency) });
    default:
      return t('Something happened to this chargeback.');
  }
}

export const SOURCES: readonly ChargebackSource[] = CHARGEBACK_SOURCES;

/** The notices the platform raises about chargebacks (the bell shows the server's English text through tServer): listed so each has its translation. */
export const NOTICE_TEXTS = [
  msg('A payment was disputed'),
  msg('A customer opened a chargeback. Open Chargebacks and answer it before the deadline.'),
  msg('Chargeback won'),
  msg('The decision was in your favour and the amount is back in your balance.'),
  msg('Chargeback lost'),
  msg('The decision was against you and the amount stays debited. Open Chargebacks for the details.'),
];
