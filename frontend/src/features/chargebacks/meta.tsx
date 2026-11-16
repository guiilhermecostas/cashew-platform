import type { ChargebackDto, ChargebackStatus } from '@cashew/shared';
import { Badge, type Tone } from '../../components/ui';
import { t } from '../../i18n';
import { statusLabel } from './sharedTexts';

const TONE: Record<ChargebackStatus, Tone> = { needs_response: 'warn', under_review: 'info', won: 'good', lost: 'bad' };

/** The status in words (colour is never the only signal), and a second badge when the deadline has passed. */
export function ChargebackStatusBadge({ chargeback }: { chargeback: Pick<ChargebackDto, 'status' | 'overdue'> }) {
  return (
    <span className="row">
      <Badge tone={chargeback.overdue ? 'bad' : TONE[chargeback.status]}>{statusLabel(chargeback.status)}</Badge>
      {chargeback.overdue && <Badge tone="bad">{t('Overdue')}</Badge>}
    </span>
  );
}
