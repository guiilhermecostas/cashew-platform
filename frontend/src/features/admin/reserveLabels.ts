import { RESERVE_LIMITS, type AdminReserveDetailDto, type Currency, type ReserveStatus } from '@cashew/shared';
import type { Tone } from '../../components/ui';
import { money } from '../../lib/format';

/** How the staff console words reserves (English only: the console is internal). */
export const RESERVE_STATUS_LABEL: Record<ReserveStatus, string> = {
  held: 'Held',
  partly_released: 'Partly released',
  released: 'Released',
};
export const RESERVE_STATUS_TONE: Record<ReserveStatus, Tone> = { held: 'warn', partly_released: 'info', released: 'good' };

/** 1000 → "10.00 %". */
export const formatPercent = (bps: number): string => `${(bps / 100).toFixed(2)} %`;

/**
 * What a person types into the percentage field ("12.5", "10", "0.25") → basis points. Plain decimal only, at most two places, 0 to 100:
 * anything else is `null` and the field says so. Integer arithmetic, so 12.5 is exactly 1250.
 */
export function parsePercentToBps(input: string): number | null {
  const s = input.trim().replace(/\s*%$/, '');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [whole = '0', frac = ''] = s.split('.');
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return bps <= RESERVE_LIMITS.maxBps ? bps : null;
}
/** The reverse, for the edit field: 1250 → "12.5", 1000 → "10", 0 → "0". */
export const bpsToPercentText = (bps: number): string => String(bps / 100);

/** Hold days as a whole number from 1 to the maximum, or `null`. */
export function parseHoldDays(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= RESERVE_LIMITS.minHoldDays && n <= RESERVE_LIMITS.maxHoldDays ? n : null;
}

export const RELEASE_REASON_LABEL: Record<string, string> = {
  scheduled: 'on schedule',
  manual: 'by staff',
  chargeback_lost: 'to cover a lost chargeback',
  sale_refunded: 'because the sale was refunded',
};

type ReserveEvent = AdminReserveDetailDto['events'][number];

/** One plain sentence for a timeline entry (the server stores facts, not prose). */
export function reserveEventSentence(e: Pick<ReserveEvent, 'kind' | 'amount' | 'actor' | 'by' | 'reason'>, currency: Currency): string {
  const amount = money(e.amount, currency);
  switch (e.kind) {
    case 'held':
      return `${amount} was held back from the sale.`;
    case 'released': {
      if (e.reason === 'manual' || e.actor === 'staff') return `${amount} was released by ${e.by ?? 'staff'}.`;
      if (e.reason === 'scheduled') return `${amount} was released on schedule.`;
      return `${amount} was released.`;
    }
    case 'covered_chargeback':
      return `${amount} was used to cover a lost chargeback.`;
    case 'sale_refunded':
      return `${amount} was released because the sale was refunded.`;
  }
}
