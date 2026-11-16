import { useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { ChargebackDto } from '@cashew/shared';
import { Button, DataTable, EmptyState, PageHeader, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { useAccess } from '../../lib/access';
import { formatDateTime, formatRelative, money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useMode } from '../../lib/mode';
import { t, tn } from '../../i18n';
import { useChargebackSummary, useChargebacksList } from './api';
import { ChargebackDetailDialog } from './ChargebackDetail';
import { ChargebackFilterBar } from './ChargebackFilterBar';
import { FILTER_PARAMS, hasActiveFilters, readFilters, writeFilters, type FilterPatch } from './filters';
import { ChargebackStatusBadge } from './meta';
import { reasonLabel } from './sharedTexts';
import './chargebacks.css';

/** Summary strip: what needs doing, and where things stand. The first tile is a filter (the to-do list). */
function Summary({ onlyNeeds, onToggle }: { onlyNeeds: boolean; onToggle: () => void }) {
  const { mode } = useMode();
  const q = useChargebackSummary(mode);
  const s = q.data;
  return (
    <section className="cb-strip" aria-label={t('Chargeback summary')} aria-busy={q.isPending}>
      <button type="button" className={`cb-tile cb-tile-todo${onlyNeeds ? ' on' : ''}`} aria-pressed={onlyNeeds} onClick={onToggle}>
        <span className="cb-tile-label">{t('Needs your response')}</span>
        <span className="cb-tile-value">{s ? s.needsResponse : '–'}</span>
        <span className={`cb-tile-sub small${s && s.overdue > 0 ? ' cb-bad' : ' muted'}`}>
          {!s
            ? ' '
            : s.overdue > 0
              ? tn(s.overdue, '{n} past its deadline', '{n} past their deadline')
              : s.nextRespondBy
                ? t('Next deadline {when}', { when: formatRelative(s.nextRespondBy) })
                : t('Nothing waiting for you')}
        </span>
      </button>
      <div className="cb-tile">
        <span className="cb-tile-label">{t('Under review')}</span>
        <span className="cb-tile-value">{s ? s.underReview : '–'}</span>
      </div>
      <div className="cb-tile">
        <span className="cb-tile-label">{t('Won')}</span>
        <span className="cb-tile-value">{s ? s.won : '–'}</span>
      </div>
      <div className="cb-tile">
        <span className="cb-tile-label">{t('Lost')}</span>
        <span className="cb-tile-value">{s ? s.lost : '–'}</span>
      </div>
    </section>
  );
}

export function ChargebacksPage() {
  useDocumentTitle(t('Chargebacks'));
  const { mode } = useMode();
  const { can } = useAccess();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);
  const selectedId = params.get('id');
  const list = useChargebacksList(mode, filters);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = hasActiveFilters(filters);
  const stale = list.isPlaceholderData;

  // The URL we pushed last is the base of the next change until it has landed (two quick changes must not overwrite each other).
  const pushed = useRef<{ url: URLSearchParams; at: number } | null>(null);
  const change = (patch: FilterPatch) => {
    const base = pushed.current && Date.now() - pushed.current.at < 1000 ? pushed.current.url : params;
    const next = writeFilters(base, patch);
    pushed.current = { url: next, at: Date.now() };
    setParams(next, { replace: true });
  };
  const clear = () => change(Object.fromEntries(FILTER_PARAMS.map((k) => [k, undefined])));
  const openDetail = (id: string) => setParams((p) => writeFilters(p, { id }), { replace: false });
  const closeDetail = () => setParams((p) => writeFilters(p, { id: undefined }), { replace: false });

  const columns: Array<Column<ChargebackDto>> = [
    {
      key: 'chargeback',
      header: t('Chargeback'),
      cell: (c) => (
        <div className="cell-stack">
          <button
            type="button"
            className="link-btn"
            onClick={() => openDetail(c.id)}
            aria-label={t('Open chargeback {id}, {amount}', { id: c.id, amount: money(c.amount, c.currency) })}
          >
            <code className="mono">{c.id}</code>
          </button>
          <span className="muted small">{formatDateTime(c.openedAt)}</span>
        </div>
      ),
    },
    { key: 'customer', header: t('Customer'), cell: (c) => <span className="trunc">{c.payment.customerEmail ?? '—'}</span> },
    {
      key: 'amount',
      header: t('Amount'),
      align: 'right',
      className: 'num',
      cell: (c) => (
        <>
          {money(c.amount, c.currency)} <span className="muted">{c.currency}</span>
        </>
      ),
    },
    { key: 'reason', header: t('Reason'), cell: (c) => reasonLabel(c.reason) },
    { key: 'status', header: t('Status'), cell: (c) => <ChargebackStatusBadge chargeback={c} /> },
    {
      key: 'respond',
      header: t('Respond by'),
      cell: (c) =>
        c.status === 'needs_response' ? (
          <span className={`nowrap${c.overdue ? ' cb-bad' : ''}`} title={formatDateTime(c.respondBy)}>
            {formatRelative(c.respondBy)}
          </span>
        ) : (
          <span className="muted">—</span>
        ),
    },
    {
      key: 'payment',
      header: t('Payment'),
      cell: (c) =>
        can('payments:read') ? (
          <Link to={`/payments?payment=${encodeURIComponent(c.payment.id)}`}>{t('View payment')}</Link>
        ) : (
          <code className="mono">{c.payment.id}</code>
        ),
    },
  ];

  const empty = filtered ? (
    <EmptyState
      icon={null}
      title={t('No chargebacks match your filters')}
      description={t('Try a different status, reason, amount or date range.')}
      action={<Button onClick={clear}>{t('Clear filters')}</Button>}
    />
  ) : (
    <EmptyState
      icon={null}
      title={t('No chargebacks yet')}
      description={t('When a customer disputes a payment it appears here and you will be asked to answer it.')}
    />
  );

  return (
    <>
      <PageHeader
        title={t('Chargebacks')}
        subtitle={
          mode === 'test'
            ? t('Sandbox chargebacks. Simulate one from a test payment to try answering it.')
            : t('Payments your customers disputed with their bank. Every chargeback must be answered before its deadline.')
        }
      />
      <div className="stack">
        <Summary
          onlyNeeds={!!filters.needsResponse}
          onToggle={() => change({ needsResponse: filters.needsResponse ? undefined : 'true', status: undefined })}
        />
        <ChargebackFilterBar filters={filters} onChange={change} onClear={clear} />
        {list.isError && rows.length === 0 ? (
          <ErrorState
            error={list.error}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
            title={t('We could not load your chargebacks')}
          />
        ) : (
          <>
            <div className={stale ? 'pay-results pay-stale' : 'pay-results'} aria-busy={list.isFetching && !list.isFetchingNextPage}>
              <DataTable
                caption={t('Chargebacks')}
                columns={columns}
                rows={list.isPending || (stale && rows.length === 0) ? undefined : rows}
                loading={list.isPending || (stale && rows.length === 0)}
                rowKey={(c) => c.id}
                onRowClick={(c) => openDetail(c.id)}
                empty={empty}
              />
            </div>
            <div className="row between wrap">
              <p className={rows.length > 0 ? 'muted small' : 'sr-only'} role="status" aria-live="polite" aria-atomic="true">
                {list.isPending
                  ? ''
                  : stale
                    ? t('Updating…')
                    : rows.length === 0
                      ? t('No chargebacks')
                      : tn(rows.length, '{n} chargeback shown', '{n} chargebacks shown')}
              </p>
              {rows.length > 0 && list.hasNextPage && (
                <Button
                  onClick={() => void list.fetchNextPage()}
                  loading={list.isFetchingNextPage}
                  loadingLabel={t('Loading more chargebacks')}
                >
                  {t('Load more')}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
      <ChargebackDetailDialog id={selectedId} onClose={closeDetail} />
    </>
  );
}
