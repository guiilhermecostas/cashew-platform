import { isCurrency } from '@cashew/shared';
import type {
  AdminChargebackDetailDto,
  ChargebackReason,
  ChargebackSource,
  ChargebackStatus,
  Currency,
  PaymentMethod,
} from '@cashew/shared';
import type { Tone } from '../../components/ui';
import { t, msg } from '../../i18n';
import { humanize, money, numberFormatter } from '../../lib/format';
import { METHOD_LABEL, STATUS_LABEL } from '../payments/meta';

/** How the staff console words chargebacks (texts marked with `msg`: translate them with `t()` where they are shown). */
export const CB_STATUS_LABEL: Record<ChargebackStatus, string> = {
  needs_response: msg('Needs response'),
  under_review: msg('Under review'),
  won: msg('Won'),
  lost: msg('Lost'),
};
export const CB_STATUS_TONE: Record<ChargebackStatus, Tone> = {
  needs_response: 'warn',
  under_review: 'info',
  won: 'good',
  lost: 'bad',
};
export const CB_REASON_LABEL: Record<ChargebackReason, string> = {
  fraudulent: msg('Fraudulent'),
  unrecognized: msg('Unrecognized'),
  product_not_received: msg('Product not received'),
  product_unacceptable: msg('Product unacceptable'),
  duplicate: msg('Duplicate'),
  subscription_canceled: msg('Subscription canceled'),
  credit_not_processed: msg('Credit not processed'),
  general: msg('General'),
};
export const CB_SOURCE_LABEL: Record<ChargebackSource, string> = {
  provider: msg('Provider'),
  staff: msg('Staff'),
  simulation: msg('Simulation'),
};
export const CB_ANSWER_LABEL = { contest: msg('Contested'), accept: msg('Accepted') } as const;

/** The chargeback rate of a merchant: from this many basis points (100 = 1.00 %) the console warns, and from the next it calls it high. */
export const RATE_WARN_BPS = 100;
export const RATE_HIGH_BPS = 200;
export const rateTone = (bps: number): Tone => (bps >= RATE_HIGH_BPS ? 'bad' : bps >= RATE_WARN_BPS ? 'warn' : 'good');
export const formatRate = (bps: number): string =>
  `${numberFormatter({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(bps / 100)} %`;
export const rateHelp = (): string =>
  t('Chargebacks as a share of successful payments in the last 90 days. From {warn} it is flagged, from {high} it is high.', {
    warn: formatRate(RATE_WARN_BPS),
    high: formatRate(RATE_HIGH_BPS),
  });

type EventDto = Pick<AdminChargebackDetailDto['events'][number], 'type' | 'actor' | 'by' | 'data'>;

const text = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const amountOf = (d: EventDto['data']) =>
  typeof d.amount === 'number' && isCurrency(d.currency)
    ? money(d.amount, d.currency as Currency)
    : typeof d.amount === 'number'
      ? String(d.amount / 100)
      : '';
const statusName = (v: string | number | null | undefined) => {
  const label = CB_STATUS_LABEL[text(v) as ChargebackStatus];
  return label ? t(label) : text(v);
};

/** One plain sentence for a timeline entry, written from its type and facts (the server stores no prose). */
export function eventSentence(e: EventDto, currency: Currency): string {
  const d = e.data;
  switch (e.type) {
    case 'opened': {
      const label = CB_REASON_LABEL[text(d.reason) as ChargebackReason];
      const values = {
        amount: typeof d.amount === 'number' ? money(d.amount, currency) : t('the payment'),
        reason: label ? t(label).toLowerCase() : t('an unknown reason'),
        by: e.by ?? '',
      };
      if (d.source === 'staff')
        return e.by
          ? t('Chargeback opened for {amount} ({reason}), registered by {by}.', values)
          : t('Chargeback opened for {amount} ({reason}), registered by staff.', values);
      if (d.source === 'simulation') return t('Chargeback opened for {amount} ({reason}), simulated by the merchant.', values);
      return t('Chargeback opened for {amount} ({reason}), reported by the provider.', values);
    }
    case 'funds_debited':
      return t("{amount} was debited from the merchant's balance.", { amount: amountOf(d) || t('The amount') });
    case 'funds_returned':
      return t("{amount} was returned to the merchant's balance.", { amount: amountOf(d) || t('The amount') });
    case 'responded':
      if (d.kind === 'accept')
        return d.late ? t('The merchant accepted the chargeback after the deadline.') : t('The merchant accepted the chargeback.');
      return d.late ? t('The merchant contested the chargeback after the deadline.') : t('The merchant contested the chargeback.');
    case 'response_updated':
      if (d.kind === 'accept')
        return d.late
          ? t('The merchant changed their answer to accepting the chargeback (after the deadline).')
          : t('The merchant changed their answer to accepting the chargeback.');
      return d.late
        ? t('The merchant changed their answer to contesting the chargeback (after the deadline).')
        : t('The merchant changed their answer to contesting the chargeback.');
    case 'status_changed': {
      const values = { from: statusName(d.from), to: statusName(d.to), by: e.by ?? '' };
      if (e.actor === 'staff')
        return e.by ? t('Status changed from {from} to {to} by {by}.', values) : t('Status changed from {from} to {to} by staff.', values);
      if (e.actor === 'system') return t('Status changed from {from} to {to} by the system.', values);
      return t('Status changed from {from} to {to}.', values);
    }
    case 'note':
      return e.by ? t('Internal note by {by}.', { by: e.by }) : t('Internal note.');
  }
}

/** A payment's status and method in the language of the screen (the payment list of the merchant dashboard words them the same way). */
export const paymentStatusLabel = (status: string): string =>
  status === 'succeeded' || status === 'failed' || status === 'refunded' ? STATUS_LABEL(status) : humanize(status);
export const paymentMethodLabel = (method: string): string => METHOD_LABEL[method as PaymentMethod] ?? humanize(method);
