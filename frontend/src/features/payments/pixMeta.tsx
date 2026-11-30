import type { PixStatus } from '@cashew/shared';
import { Badge, type Tone } from '../../components/ui';
import { PIX_STATUS_LABEL } from './pixLabels';

/** Pix (ADR-0032): the badge of a charge's state, used by the Pix list and the payment details only (their screens load on demand). */
const PIX_STATUS: Record<PixStatus, { tone: Tone; path: string }> = {
  pending: { tone: 'warn', path: 'M12 6.5V12l3.5 2' },
  paid: { tone: 'good', path: 'M5 12.5l4.5 4.5L19 7.5' },
  refund_requested: { tone: 'warn', path: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3' },
  refunded: { tone: 'neutral', path: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3' },
  med: { tone: 'bad', path: 'M12 7v6M12 17v.5' },
  expired: { tone: 'neutral', path: 'M6 12h12' },
};

/** Badge of a Pix charge: icon + text, like the payment status badge (colour is never the only signal). */
export function PixStatusBadge({ status }: { status: PixStatus }) {
  const m = PIX_STATUS[status];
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
      {PIX_STATUS_LABEL(status)}
    </Badge>
  );
}
