import type { PayoutStatus } from '@cashew/shared';
import { Badge, type Tone } from '../../components/ui';

const META: Record<PayoutStatus, { label: string; tone: Tone; path: string }> = {
  pending: { label: 'Pending', tone: 'neutral', path: 'M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z' },
  in_transit: { label: 'In transit', tone: 'brand', path: 'M5 12h14M13 6l6 6-6 6' },
  paid: { label: 'Paid', tone: 'good', path: 'M5 12.5l4.5 4.5L19 7.5' },
  failed: { label: 'Failed', tone: 'bad', path: 'M6 6l12 12M18 6L6 18' },
  canceled: { label: 'Canceled', tone: 'neutral', path: 'M6 12h12' },
};

export function PayoutStatusBadge({ status }: { status: PayoutStatus }) {
  const m = META[status];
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
