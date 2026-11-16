import type { AdminChargebackDetailDto, ChargebackReason, ChargebackSource, ChargebackStatus, Currency } from '@cashew/shared';
import type { Tone } from '../../components/ui';
import { money } from '../../lib/format';

/** How the staff console words chargebacks (English only: the console is internal). */
export const CB_STATUS_LABEL: Record<ChargebackStatus, string> = {
  needs_response: 'Needs response',
  under_review: 'Under review',
  won: 'Won',
  lost: 'Lost',
};
export const CB_STATUS_TONE: Record<ChargebackStatus, Tone> = {
  needs_response: 'warn',
  under_review: 'info',
  won: 'good',
  lost: 'bad',
};
export const CB_REASON_LABEL: Record<ChargebackReason, string> = {
  fraudulent: 'Fraudulent',
  unrecognized: 'Unrecognized',
  product_not_received: 'Product not received',
  product_unacceptable: 'Product unacceptable',
  duplicate: 'Duplicate',
  subscription_canceled: 'Subscription canceled',
  credit_not_processed: 'Credit not processed',
  general: 'General',
};
export const CB_SOURCE_LABEL: Record<ChargebackSource, string> = { provider: 'Provider', staff: 'Staff', simulation: 'Simulation' };
export const CB_ANSWER_LABEL = { contest: 'Contested', accept: 'Accepted' } as const;

/** The chargeback rate of a merchant: from this many basis points (100 = 1.00 %) the console warns, and from the next it calls it high. */
export const RATE_WARN_BPS = 100;
export const RATE_HIGH_BPS = 200;
export const rateTone = (bps: number): Tone => (bps >= RATE_HIGH_BPS ? 'bad' : bps >= RATE_WARN_BPS ? 'warn' : 'good');
export const formatRate = (bps: number): string => `${(bps / 100).toFixed(2)} %`;
export const RATE_HELP = `Chargebacks as a share of successful payments in the last 90 days. From ${formatRate(RATE_WARN_BPS)} it is flagged, from ${formatRate(RATE_HIGH_BPS)} it is high.`;

type EventDto = Pick<AdminChargebackDetailDto['events'][number], 'type' | 'actor' | 'by' | 'data'>;

const text = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const amountOf = (d: EventDto['data']) =>
  typeof d.amount === 'number' && (d.currency === 'USD' || d.currency === 'EUR')
    ? money(d.amount, d.currency as Currency)
    : typeof d.amount === 'number'
      ? String(d.amount / 100)
      : '';
const statusName = (v: string | number | null | undefined) => CB_STATUS_LABEL[text(v) as ChargebackStatus] ?? text(v);

/** One plain sentence for a timeline entry, written from its type and facts (the server stores no prose). */
export function eventSentence(e: EventDto, currency: Currency): string {
  const d = e.data;
  switch (e.type) {
    case 'opened': {
      const reason = CB_REASON_LABEL[text(d.reason) as ChargebackReason]?.toLowerCase() ?? 'an unknown reason';
      const how =
        d.source === 'staff'
          ? `registered${e.by ? ` by ${e.by}` : ' by staff'}`
          : d.source === 'simulation'
            ? 'simulated by the merchant'
            : 'reported by the provider';
      return `Chargeback opened for ${typeof d.amount === 'number' ? money(d.amount, currency) : 'the payment'} (${reason}), ${how}.`;
    }
    case 'funds_debited':
      return `${amountOf(d) || 'The amount'} was debited from the merchant's balance.`;
    case 'funds_returned':
      return `${amountOf(d) || 'The amount'} was returned to the merchant's balance.`;
    case 'responded':
      return `The merchant ${d.kind === 'accept' ? 'accepted the chargeback' : 'contested the chargeback'}${d.late ? ' after the deadline' : ''}.`;
    case 'response_updated':
      return `The merchant changed their answer to ${d.kind === 'accept' ? 'accepting' : 'contesting'} the chargeback${d.late ? ' (after the deadline)' : ''}.`;
    case 'status_changed': {
      const who = e.actor === 'staff' ? (e.by ? ` by ${e.by}` : ' by staff') : e.actor === 'system' ? ' by the system' : '';
      return `Status changed from ${statusName(d.from)} to ${statusName(d.to)}${who}.`;
    }
    case 'note':
      return `Internal note${e.by ? ` by ${e.by}` : ''}.`;
  }
}
