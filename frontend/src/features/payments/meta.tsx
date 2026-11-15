import type { PaymentMethod, PaymentStatus } from '@cashew/shared';
import { Badge, type Tone } from '../../components/ui';

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  card: 'Card',
  apple_pay: 'Apple Pay',
  google_pay: 'Google Pay',
  sepa_debit: 'SEPA Direct Debit',
  ideal: 'iDEAL',
  bank_transfer: 'Bank transfer',
  mbway: 'MB WAY',
};

const STATUS: Record<PaymentStatus, { label: string; tone: Tone; path: string }> = {
  succeeded: { label: 'Succeeded', tone: 'good', path: 'M5 12.5l4.5 4.5L19 7.5' },
  failed: { label: 'Failed', tone: 'bad', path: 'M6 6l12 12M18 6L6 18' },
  refunded: { label: 'Refunded', tone: 'neutral', path: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3' },
};
export const STATUS_LABEL = (s: PaymentStatus) => STATUS[s].label;

/** Status badge: icon + text (colour is never the only signal). */
export function StatusBadge({ status }: { status: PaymentStatus }) {
  const m = STATUS[status];
  return (
    <Badge tone={m.tone}>
      <svg
        width={12}
        height={12}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d={m.path} />
      </svg>
      {m.label}
    </Badge>
  );
}
