import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CHARGEBACK_OPEN_STATUSES, type ChargebackDetailDto } from '@cashew/shared';
import { Banner, Button, CopyButton, Dialog, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { useAccess } from '../../lib/access';
import { isApiError } from '../../lib/api';
import { formatDateTime, formatRelative, money } from '../../lib/format';
import { t } from '../../i18n';
import { useChargeback } from './api';
import { ChargebackStatusBadge } from './meta';
import { ResponseForm } from './ResponseForm';
import { eventText, reasonLabel, REASON_HELP, sourceLabel } from './sharedTexts';
import { METHOD_LABEL } from '../payments/meta';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="dl-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const methodText = (method: string): string => (method in METHOD_LABEL ? METHOD_LABEL[method as keyof typeof METHOD_LABEL] : method);

export function ChargebackDetailDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Dialog
      open={!!id}
      onClose={onClose}
      wide
      title={t('Chargeback')}
      description={id ?? undefined}
      footer={<Button onClick={onClose}>{t('Close')}</Button>}
    >
      {id && <Body key={id} id={id} onClose={onClose} />}
    </Dialog>
  );
}

function Body({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useChargeback(id);
  if (q.isError && !q.data) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <Banner tone="warn" title={t('Chargeback not found')}>
        {t('It may belong to a different environment. Check the Test / Live switch.')}
      </Banner>
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load this chargeback')} />
    );
  }
  if (!q.data)
    return (
      <div className="stack" aria-busy="true">
        <Skeleton width="50%" height={28} />
        <Skeleton height={16} />
        <Skeleton height={16} />
      </div>
    );
  return <Loaded data={q.data} onClose={onClose} />;
}

function Loaded({ data, onClose }: { data: ChargebackDetailDto; onClose: () => void }) {
  const { chargeback: c, events } = data;
  const { can } = useAccess();
  const [editing, setEditing] = useState(false);
  const open = (CHARGEBACK_OPEN_STATUSES as readonly string[]).includes(c.status);
  const mayRespond = can('chargebacks:respond');
  const amount = money(c.amount, c.currency);
  return (
    <div className="stack-5 stack">
      <div className="stack-2 stack">
        <div className="drawer-amount">{amount}</div>
        <div className="row wrap">
          <ChargebackStatusBadge chargeback={c} />
          <span className="muted small">{reasonLabel(c.reason)}</span>
        </div>
      </div>

      {c.overdue && (
        <Banner tone="bad" title={t('The deadline passed')}>
          {t('You can still answer; late answers are marked as late.')}
        </Banner>
      )}
      {c.status === 'won' && <Banner tone="good">{t('Decided in your favour. The amount is back in your balance.')}</Banner>}
      {c.status === 'lost' && <Banner tone="bad">{t('Decided against you. The amount stays debited from your balance.')}</Banner>}

      <section className="stack" aria-labelledby="cb-facts">
        <h3 id="cb-facts" className="deliveries-title">
          {t('Details')}
        </h3>
        <dl className="dl">
          <Row label={t('Chargeback ID')}>
            <span className="row">
              <code className="mono">{c.id}</code>
              <CopyButton value={c.id} label={t('Copy ID')} />
            </span>
          </Row>
          <Row label={t('Reason')}>
            <span className="stack">
              {reasonLabel(c.reason)}
              <span className="muted small">{t(REASON_HELP[c.reason])}</span>
            </span>
          </Row>
          <Row label={t('Disputed amount')}>{amount}</Row>
          <Row label={t('Opened')}>{formatDateTime(c.openedAt)}</Row>
          <Row label={t('Respond by')}>
            <span title={formatDateTime(c.respondBy)}>
              {formatDateTime(c.respondBy)}
              {c.status === 'needs_response' && <span className="muted small"> · {formatRelative(c.respondBy)}</span>}
            </span>
          </Row>
          {c.resolvedAt && <Row label={t('Decided')}>{formatDateTime(c.resolvedAt)}</Row>}
          <Row label={t('Source')}>{sourceLabel(c.source)}</Row>
          <Row label={t('Environment')}>{c.mode === 'live' ? t('Live') : t('Test')}</Row>
        </dl>
        <p className="muted small">
          {t('The disputed amount was taken from your balance when the chargeback opened. If it is decided in your favour it is returned.')}
        </p>
      </section>

      <section className="stack" aria-labelledby="cb-payment">
        <h3 id="cb-payment" className="deliveries-title">
          {t('The payment')}
        </h3>
        <dl className="dl">
          <Row label={t('Payment ID')}>
            {can('payments:read') ? (
              <Link to={`/payments?payment=${encodeURIComponent(c.payment.id)}`} onClick={onClose}>
                <code className="mono">{c.payment.id}</code>
              </Link>
            ) : (
              <code className="mono">{c.payment.id}</code>
            )}
          </Row>
          <Row label={t('Amount')}>{money(c.payment.amount, c.payment.currency)}</Row>
          <Row label={t('Method')}>
            {methodText(c.payment.method)}
            {c.payment.cardBrand && <span className="muted"> · {c.payment.cardBrand}</span>}
          </Row>
          <Row label={t('Customer')}>{c.payment.customerEmail ?? <span className="muted">—</span>}</Row>
          <Row label={t('Description')}>{c.payment.description ?? <span className="muted">—</span>}</Row>
          <Row label={t('Paid on')}>{formatDateTime(c.payment.createdAt)}</Row>
        </dl>
      </section>

      <section className="stack" aria-labelledby="cb-answer">
        <h3 id="cb-answer" className="deliveries-title">
          {t('Your answer')}
        </h3>
        {c.response && !editing && (
          <div className="cb-answer">
            <div className="row wrap">
              <b>{c.response.kind === 'contest' ? t('Contested') : t('Accepted')}</b>
              <span className="muted small">
                {t('{who} on {when}', { who: c.response.respondedBy, when: formatDateTime(c.response.respondedAt) })}
              </span>
            </div>
            {/* The merchant's own text, shown as PLAIN TEXT: line breaks kept, nothing interpreted. */}
            {c.response.text ? (
              <p className="cb-answer-text">{c.response.text}</p>
            ) : (
              <p className="muted small">{t('No explanation was given.')}</p>
            )}
          </div>
        )}
        {open && mayRespond && (editing || !c.response) && (
          <ResponseForm chargeback={c} onDone={() => setEditing(false)} {...(c.response ? { onCancel: () => setEditing(false) } : {})} />
        )}
        {open && mayRespond && c.response && !editing && (
          <div className="row">
            <Button onClick={() => setEditing(true)}>{t('Update your answer')}</Button>
          </div>
        )}
        {open && !mayRespond && !c.response && (
          <Banner tone="info">
            {t('This chargeback has not been answered yet. Ask the account owner for access to answer chargebacks.')}
          </Banner>
        )}
        {open && !mayRespond && c.response && <p className="muted small">{t('Ask the account owner for access to answer chargebacks.')}</p>}
        {!open && !c.response && <p className="muted small">{t('It was decided without an answer from you.')}</p>}
      </section>

      <section className="stack" aria-labelledby="cb-history">
        <h3 id="cb-history" className="deliveries-title">
          {t('History')}
        </h3>
        <ol className="cb-timeline">
          {events.map((e) => (
            <li key={e.id}>
              <time dateTime={e.at} className="muted small">
                {formatDateTime(e.at)}
              </time>
              <span>{eventText(e, { currency: c.currency })}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
