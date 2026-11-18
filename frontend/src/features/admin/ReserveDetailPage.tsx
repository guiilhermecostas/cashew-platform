import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Banner, Button, Card, CardBody, CardHeader, EmptyState, LinkButton, PageHeader, PageSpinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { formatDate, formatDateTime, money } from '../../lib/format';
import { useReserve } from './api';
import { KeyValues } from './components';
import { ReserveReleaseDialog, type ReleaseTarget } from './ReserveReleaseDialog';
import { ReserveStatusBadge, isOverdue } from './ReservesPage';
import { paymentMethodLabel, paymentStatusLabel } from './chargebackLabels';
import { formatPercent, reserveEventSentence } from './reserveLabels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

/** One reserve: the sale it came from, the merchant, the terms it was held under and everything that happened to it, oldest first. */
export function ReserveDetailPage() {
  const { id = '' } = useParams();
  useAdminTitle(t('Reserve'));
  const { can } = useStaff();
  const q = useReserve(id);
  const [releasing, setReleasing] = useState<ReleaseTarget | null>(null);

  if (q.isPending) return <PageSpinner label={t('Loading the reserve…')} />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title={t('Reserve not found')}
        description={t('There is no reserve with this id.')}
        action={
          <LinkButton to="/admin/reserves" variant="primary">
            {t('Back to reserves')}
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load this reserve')} />
    );
  }
  const { reserve: r, payment: p, events } = q.data;
  const canRelease = can('reserves:manage') && r.held > 0 && !r.locked;

  return (
    <>
      <PageHeader
        title={t('Reserve of {amount}', { amount: money(r.amount, r.currency) })}
        subtitle={
          <>
            <span className="mono">{r.id}</span> ·{' '}
            {t('{percent} of a {amount} sale', { percent: formatPercent(r.percentBps), amount: money(r.saleAmount, r.currency) })}
          </>
        }
        actions={
          <>
            <ReserveStatusBadge r={r} />
            {canRelease && (
              <Button variant="primary" onClick={() => setReleasing({ kind: 'reserve', reserve: r })}>
                {t('Release held funds')}
              </Button>
            )}
            <LinkButton to="/admin/reserves">{t('All reserves')}</LinkButton>
          </>
        }
      />
      <div className="stack">
        {r.locked && (
          <Banner tone="bad" title={t('This merchant’s reserve is locked permanently')}>
            {t('Fraud was found on the account. What is held stays held and nothing is released, by anyone.')}
          </Banner>
        )}
        {!r.locked && isOverdue(r) && (
          <Banner tone="warn" title={t('Past its release date and still held')}>
            {t('It was due on {date}. The platform releases it on its next sweep, unless the merchant has an open chargeback.', {
              date: formatDate(r.releaseOn),
            })}
          </Banner>
        )}
        <div className="adm-detail">
          <aside className="adm-detail-aside stack" aria-label={t('Summary')}>
            <Card as="section" aria-label={t('Merchant')}>
              <CardHeader title={t('Merchant')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Name'), value: r.merchantName },
                    { label: t('E-mail'), value: r.merchantEmail },
                    {
                      label: t('Account'),
                      value: can('merchants:read') ? (
                        <Link to={`/admin/merchants/${encodeURIComponent(r.accountId)}`} className="adm-link mono">
                          {r.accountId}
                        </Link>
                      ) : (
                        <span className="mono">{r.accountId}</span>
                      ),
                    },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label={t('Sale')}>
              <CardHeader title={t('Sale')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Payment'), value: <span className="mono">{p.id}</span> },
                    { label: t('Amount'), value: `${money(p.amount, r.currency)} ${r.currency}` },
                    { label: t('Fee'), value: money(p.fee, r.currency) },
                    { label: t('Method'), value: paymentMethodLabel(p.method) },
                    { label: t('Customer'), value: p.customerEmail },
                    { label: t('Paid'), value: formatDateTime(p.createdAt) },
                    { label: t('Status'), value: paymentStatusLabel(p.status) },
                  ]}
                />
                {can('payments:read') && (
                  <p className="muted small" style={{ marginTop: 8 }}>
                    <Link to={`/admin/payments`}>{t('Open the payments page')}</Link>
                  </p>
                )}
              </CardBody>
            </Card>
          </aside>
          <div className="adm-detail-main stack">
            <Card as="section" aria-label={t('The reserve')}>
              <CardHeader
                title={t('The reserve')}
                subtitle={t('Held under the terms the merchant had at the time of the sale')}
                level={2}
              />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Percent of the sale'), value: formatPercent(r.percentBps) },
                    { label: t('Retained'), value: `${money(r.amount, r.currency)} ${r.currency}` },
                    { label: t('Released'), value: money(r.released, r.currency) },
                    { label: t('Still held'), value: money(r.held, r.currency) },
                    { label: t('Held since'), value: formatDateTime(r.createdAt) },
                    { label: t('Release on'), value: formatDate(r.releaseOn) },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label={t('Timeline')}>
              <CardHeader title={t('Timeline')} subtitle={t('Everything that happened to this reserve, oldest first.')} level={2} />
              <CardBody>
                <ol className="adm-timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <span className="muted small nowrap">{formatDateTime(e.at)}</span>
                      </div>
                      <div>{reserveEventSentence(e, r.currency)}</div>
                      {e.chargebackId && can('chargebacks:read') && (
                        <Link to={`/admin/chargebacks/${encodeURIComponent(e.chargebackId)}`} className="small">
                          {t('Open the chargeback')}
                        </Link>
                      )}
                      {e.note && <p className="adm-answer adm-note">{e.note}</p>}
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          </div>
        </div>
      </div>
      <ReserveReleaseDialog target={releasing} onClose={() => setReleasing(null)} />
    </>
  );
}
