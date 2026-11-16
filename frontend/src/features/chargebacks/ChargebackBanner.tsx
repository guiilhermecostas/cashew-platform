import { Banner, LinkButton } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { t, tn } from '../../i18n';
import { useChargebackSummary } from './api';

/**
 * A calm, persistent reminder on every page of the dashboard while chargebacks wait for an answer. It is loaded on demand and only for the people who
 * may read chargebacks (AppLayout), so nobody else makes the request. Silent when nothing is waiting.
 */
export default function ChargebackBanner() {
  const { mode } = useMode();
  const { data } = useChargebackSummary(mode);
  if (!data || data.needsResponse === 0) return null;
  return (
    <Banner
      tone={data.overdue > 0 ? 'bad' : 'warn'}
      role="none"
      title={tn(data.needsResponse, '{n} chargeback needs your response', '{n} chargebacks need your response')}
      actions={
        <LinkButton to="/chargebacks?needsResponse=true" size="sm" variant="primary">
          {t('Answer now')}
        </LinkButton>
      }
    >
      {data.overdue > 0
        ? tn(
            data.overdue,
            '{n} is past its deadline. You can still answer it; late answers are marked as late.',
            '{n} are past their deadline. You can still answer them; late answers are marked as late.',
          )
        : data.nextRespondBy
          ? t('The nearest deadline is {when}.', { when: formatDateTime(data.nextRespondBy) })
          : ''}
    </Banner>
  );
}
