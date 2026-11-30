import type { PaymentMethod, PaymentStatus } from '@cashew/shared';
import { Badge, type Tone } from '../../components/ui';
import { t, tc } from '../../i18n';

/** The name of each payment method in the language of the screen. Getters, so every read is translated NOW (the table is shared with other pages). */
export const METHOD_LABEL = {
  get card() {
    return t('Card');
  },
  get apple_pay() {
    return t('Apple Pay');
  },
  get google_pay() {
    return t('Google Pay');
  },
  get sepa_debit() {
    return t('SEPA Direct Debit');
  },
  get ideal() {
    return t('iDEAL');
  },
  get bank_transfer() {
    return t('Bank transfer');
  },
  get mbway() {
    return t('MB WAY');
  },
  get pix() {
    return t('Pix');
  },
} as Record<PaymentMethod, string>;

const STATUS: Record<PaymentStatus, { tone: Tone; path: string }> = {
  succeeded: { tone: 'good', path: 'M5 12.5l4.5 4.5L19 7.5' },
  failed: { tone: 'bad', path: 'M6 6l12 12M18 6L6 18' },
  refunded: { tone: 'neutral', path: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3' },
};
/** The status of a PAYMENT in words (a context: a failed payment is "recusado", a failed withdrawal "falhou"). */
export const STATUS_LABEL = (s: PaymentStatus): string =>
  ({
    succeeded: tc('payment status', 'Succeeded'),
    failed: tc('payment status', 'Failed'),
    refunded: tc('payment status', 'Refunded'),
  })[s];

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
      {STATUS_LABEL(status)}
    </Badge>
  );
}
