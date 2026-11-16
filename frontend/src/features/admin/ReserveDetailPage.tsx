import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Banner, Button, Card, CardBody, CardHeader, EmptyState, LinkButton, PageHeader, PageSpinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDate, formatDateTime, humanize, money } from '../../lib/format';
import { useReserve } from './api';
import { KeyValues } from './components';
import { ReserveReleaseDialog, type ReleaseTarget } from './ReserveReleaseDialog';
import { ReserveStatusBadge, isOverdue } from './ReservesPage';
import { formatPercent, reserveEventSentence } from './reserveLabels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

/** One reserve: the sale it came from, the merchant, the terms it was held under and everything that happened to it, oldest first. */
export function ReserveDetailPage() {
  const { id = '' } = useParams();
  useAdminTitle('Reserve');
  const { can } = useStaff();
  const q = useReserve(id);
  const [releasing, setReleasing] = useState<ReleaseTarget | null>(null);

  if (q.isPending) return <PageSpinner label="Loading the reserve…" />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title="Reserve not found"
        description="There is no reserve with this id."
        action={
          <LinkButton to="/admin/reserves" variant="primary">
            Back to reserves
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load this reserve" />
    );
  }
  const { reserve: r, payment: p, events } = q.data;
  const canRelease = can('reserves:manage') && r.held > 0 && !r.locked;

  return (
    <>
      <PageHeader
        title={`Reserve of ${money(r.amount, r.currency)}`}
        subtitle={
          <>
            <span className="mono">{r.id}</span> · {formatPercent(r.percentBps)} of a {money(r.saleAmount, r.currency)} sale
          </>
        }
        actions={
          <>
            <ReserveStatusBadge r={r} />
            {canRelease && (
              <Button variant="primary" onClick={() => setReleasing({ kind: 'reserve', reserve: r })}>
                Release held funds
              </Button>
            )}
            <LinkButton to="/admin/reserves">All reserves</LinkButton>
          </>
        }
      />
      <div className="stack">
        {r.locked && (
          <Banner tone="bad" title="This merchant’s reserve is locked permanently">
            Fraud was found on the account. What is held stays held and nothing is released, by anyone.
          </Banner>
        )}
        {!r.locked && isOverdue(r) && (
          <Banner tone="warn" title="Past its release date and still held">
            It was due on {formatDate(r.releaseOn)}. The platform releases it on its next sweep, unless the merchant has an open chargeback.
          </Banner>
        )}
        <div className="adm-detail">
          <aside className="adm-detail-aside stack" aria-label="Summary">
            <Card as="section" aria-label="Merchant">
              <CardHeader title="Merchant" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Name', value: r.merchantName },
                    { label: 'E-mail', value: r.merchantEmail },
                    {
                      label: 'Account',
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
            <Card as="section" aria-label="Sale">
              <CardHeader title="Sale" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Payment', value: <span className="mono">{p.id}</span> },
                    { label: 'Amount', value: `${money(p.amount, r.currency)} ${r.currency}` },
                    { label: 'Fee', value: money(p.fee, r.currency) },
                    { label: 'Method', value: humanize(p.method) },
                    { label: 'Customer', value: p.customerEmail },
                    { label: 'Paid', value: formatDateTime(p.createdAt) },
                    { label: 'Status', value: humanize(p.status) },
                  ]}
                />
                {can('payments:read') && (
                  <p className="muted small" style={{ marginTop: 8 }}>
                    <Link to={`/admin/payments`}>Open the payments page</Link>
                  </p>
                )}
              </CardBody>
            </Card>
          </aside>
          <div className="adm-detail-main stack">
            <Card as="section" aria-label="The reserve">
              <CardHeader title="The reserve" subtitle="Held under the terms the merchant had at the time of the sale" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Percent of the sale', value: formatPercent(r.percentBps) },
                    { label: 'Retained', value: `${money(r.amount, r.currency)} ${r.currency}` },
                    { label: 'Released', value: money(r.released, r.currency) },
                    { label: 'Still held', value: money(r.held, r.currency) },
                    { label: 'Held since', value: formatDateTime(r.createdAt) },
                    { label: 'Release on', value: formatDate(r.releaseOn) },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label="Timeline">
              <CardHeader title="Timeline" subtitle="Everything that happened to this reserve, oldest first." level={2} />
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
                          Open the chargeback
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
