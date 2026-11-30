import { useMemo } from 'react';
import type { Mode, PixChargeDto } from '@cashew/shared';
import { Button, DataTable, EmptyState, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { t } from '../../i18n';
import { formatDateTime, money } from '../../lib/format';
import { hasActiveFilters, type PaymentFilters } from './filters';
import { usePixChargesList } from './pixApi';
import { pixResultsSummary } from './pixFilters';
import { Highlight } from './highlight';
import { MethodCell } from './MethodLogo';
import { PixStatusBadge } from './pixMeta';

/**
 * The Pix list of the Payments page (`method=pix`, ADR-0032): every Pix charge in any state. A charge is not a payment until it is paid (ADR-0010), so
 * `pending` and `expired` rows are shown here and counted nowhere (no totals, no balance, no KPI); only a charge that has a payment opens the payment's
 * details. Filters and the URL are the page's own (see filters.ts): this view only reads them.
 */
export function PixChargesView({
  mode,
  filters,
  onOpenPayment,
  onClear,
  onCreate,
}: {
  mode: Mode;
  filters: PaymentFilters;
  onOpenPayment: (id: string) => void;
  onClear: () => void;
  /** Offered when the list is empty and nothing is filtered; undefined when the member may not create payments. */
  onCreate?: (() => void) | undefined;
}) {
  const list = usePixChargesList(mode, filters);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  // The method itself (Pix) is what makes this the Pix list: it is not a narrowing of it.
  const filtered = hasActiveFilters({ ...filters, method: undefined });
  const stale = list.isPlaceholderData;
  const loading = list.isPending || (stale && rows.length === 0);

  const columns: Array<Column<PixChargeDto>> = [
    {
      key: 'amount',
      header: t('Amount'),
      align: 'right',
      className: 'num',
      cell: (c) =>
        c.hasPayment ? (
          <button
            type="button"
            className="link-btn pay-amount"
            onClick={() => onOpenPayment(c.id)}
            aria-label={t('Open payment {id}, {amount}', { id: c.id, amount: money(c.amount, c.currency) })}
          >
            {money(c.amount, c.currency)} <span className="muted">{c.currency}</span>
          </button>
        ) : (
          <span className="pay-amount">
            {money(c.amount, c.currency)} <span className="muted">{c.currency}</span>
          </span>
        ),
    },
    {
      key: 'status',
      header: t('Status'),
      cell: (c) => (
        <div className="cell-stack">
          <PixStatusBadge status={c.pixStatus} />
          {c.pixStatus === 'pending' && (
            <span className="muted small nowrap">{t('Expires {date}', { date: formatDateTime(c.expiresAt) })}</span>
          )}
        </div>
      ),
    },
    { key: 'method', header: t('Method'), cell: () => <MethodCell method="pix" /> },
    {
      key: 'customer',
      header: t('Customer'),
      cell: (c) => (
        <div className="cell-stack">
          <span className="trunc">{c.customerEmail ? <Highlight text={c.customerEmail} query={filters.q} /> : '—'}</span>
          {c.description && (
            <span className="muted small trunc">
              <Highlight text={c.description} query={filters.q} />
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'date',
      header: (
        <span>
          {t('Date')}
          <span className="sr-only"> {t('(newest first)')}</span> <span aria-hidden="true">↓</span>
        </span>
      ),
      cell: (c) => <span className="nowrap">{formatDateTime(c.createdAt)}</span>,
    },
  ];

  const empty = filtered ? (
    <EmptyState
      icon={null}
      title={t('No Pix charges match your filters')}
      description={
        filters.q
          ? t('Nothing found for “{q}”. Check the spelling, use fewer words, or widen the other filters.', { q: filters.q })
          : t('Try a different status or date range.')
      }
      action={<Button onClick={onClear}>{t('Clear filters')}</Button>}
    />
  ) : (
    <EmptyState
      icon={null}
      title={mode === 'live' ? t('Live Pix charges will appear here') : t('No Pix charges yet')}
      description={
        mode === 'live'
          ? t('Create a payment link in BRL or use the API. Every Pix code you generate shows up here, paid or not.')
          : t('Create a payment in BRL and open its checkout link to try Pix. The code shows here as pending until it is paid.')
      }
      action={
        onCreate && (
          <Button variant="primary" onClick={onCreate}>
            {t('Create payment')}
          </Button>
        )
      }
    />
  );

  if (list.isError && rows.length === 0)
    return (
      <ErrorState
        error={list.error}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
        title={t('We could not load your Pix charges')}
      />
    );

  return (
    <>
      <p className="muted small">
        {t(
          'Pix charges that are pending or expired are not payments yet: they do not count in your balance or reports until they are paid.',
        )}
      </p>
      <div className={stale ? 'pay-results pay-stale' : 'pay-results'} aria-busy={list.isFetching && !list.isFetchingNextPage}>
        <DataTable
          caption={t('Pix charges')}
          columns={columns}
          rows={loading ? undefined : rows}
          loading={loading}
          rowKey={(c) => c.id}
          empty={empty}
        />
      </div>
      {list.isError && (
        <ErrorState error={list.error} onRetry={() => void list.fetchNextPage()} title={t('We could not load more Pix charges')} />
      )}
      <div className="row between wrap">
        <p
          className={rows.length > 0 ? 'muted small' : 'sr-only'}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="results-summary"
        >
          {list.isPending
            ? ''
            : stale || (list.isFetching && !list.isFetchingNextPage)
              ? t('Updating…')
              : rows.length === 0
                ? filtered
                  ? t('No Pix charges match your filters')
                  : t('No Pix charges')
                : pixResultsSummary({ shown: rows.length, hasMore: !!list.hasNextPage, filtered })}
        </p>
        {rows.length > 0 && list.hasNextPage && (
          <Button onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage} loadingLabel={t('Loading more Pix charges')}>
            {t('Load more')}
          </Button>
        )}
      </div>
    </>
  );
}
