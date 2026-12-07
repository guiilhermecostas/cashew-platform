import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { PaymentDto, PixChargeDto } from '@cashew/shared';
import { Button, DataTable, EmptyState, Icon, PageHeader, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { useAccess } from '../../lib/access';
import { t } from '../../i18n';
import { useDocumentTitle } from '../../lib/hooks';
import { formatDateTime, money } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { usePaymentsList } from './api';
import { CreatePaymentDialog } from './CreatePaymentDialog';
import { ExportDialog } from './ExportDialog';
import { FILTER_PARAMS, hasActiveFilters, readFilters, resultsSummary, writeFilters } from './filters';
import { Highlight } from './highlight';
import { StatusBadge } from './meta';
import { PixStatusBadge } from './pixMeta';
import { usePixChargesList } from './pixApi';
import { MethodCell } from './MethodLogo';
import { PaymentDrawer } from './PaymentDrawer';
import { PaymentFilterBar, type FilterPatch } from './PaymentFilterBar';
import { PixChargesView } from './PixChargesView';
import './payments.css';

/** A Pix code still waiting to be paid, shown among the payments (it is not a payment: ADR-0010, so it is counted nowhere and has no details). */
type WaitingPix = Omit<PaymentDto, 'status'> & { status: 'waiting'; expiresAt: string };
type Row = PaymentDto | WaitingPix;
const WAITING_POLL_MS = 15_000;
const waitingOf = (c: PixChargeDto): WaitingPix => ({
  id: c.id,
  mode: c.mode,
  amount: c.amount,
  currency: c.currency,
  fee: c.fee,
  net: c.net,
  status: 'waiting',
  method: 'pix',
  cardBrand: null,
  description: c.description,
  customerEmail: c.customerEmail,
  failureCode: null,
  createdAt: c.createdAt,
  pixStatus: 'pending',
  expiresAt: c.expiresAt,
});

/**
 * Filters live in the URL (?q=&status=&currency=&method=&from=&to=&payment=) so views can be shared and survive reloads; see filters.ts.
 * Invalid values in the URL are ignored.
 */
export function PaymentsPage() {
  useDocumentTitle(t('Payments'));
  const { mode } = useMode();
  const [params, setParams] = useSearchParams();
  const mayCreate = useAccess().can('payments:create'); // other roles see payments but are not offered to create one
  const filters = useMemo(() => readFilters(params), [params]);
  const { currency } = filters;
  const selectedId = params.get('payment');
  // /payments?create=1 (linked from the docs) opens the create-payment dialog straight away.
  const [creating, setCreating] = useState(() => mayCreate && params.get('create') === '1');
  useEffect(() => {
    if (params.get('create'))
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          n.delete('create');
          return n;
        },
        { replace: true },
      );
  }, [params, setParams]);

  const [exporting, setExporting] = useState(false);
  // `method=pix` is the list of Pix charges (all their states, ADR-0032): the payments query is not made then.
  const pixView = filters.method === 'pix';
  const list = usePaymentsList(mode, filters, !pixView);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = hasActiveFilters(filters);
  const firstPage = list.data?.pages[0];
  // Pix codes waiting to be paid appear at the top of the default list (what the payer has not paid yet is still worth seeing); a filter that cannot match
  // them (a payment status, another method or currency) leaves them out, and the full Pix list stays under the Pix method.
  const showWaiting = !pixView && !filters.status && !filters.method && (!filters.currency || filters.currency === 'BRL');
  const waitingList = usePixChargesList(mode, { ...filters, pixStatus: 'pending' }, showWaiting, WAITING_POLL_MS);
  const waitingCount = waitingList.data?.pages[0]?.data.length;
  const qc = useQueryClient();
  const prevWaiting = useRef<number | undefined>(undefined);
  useEffect(() => {
    // A code that left the waiting list was paid (or expired): the payments list may have a new row.
    if (prevWaiting.current !== undefined && waitingCount !== undefined && waitingCount < prevWaiting.current)
      void qc.invalidateQueries({ queryKey: ['payments', mode] });
    prevWaiting.current = waitingCount;
  }, [waitingCount, qc, mode]);
  const waiting = useMemo(() => {
    if (!showWaiting) return [];
    const all = (waitingList.data?.pages.flatMap((p) => p.data) ?? []).map(waitingOf);
    // With more payments to load, only the codes newer than the oldest loaded payment: the older ones come in order as the list grows.
    const oldest = rows.at(-1)?.createdAt;
    return list.hasNextPage && oldest ? all.filter((w) => w.createdAt >= oldest) : all;
  }, [showWaiting, waitingList.data, rows, list.hasNextPage]);
  const shownRows = useMemo<Row[]>(
    () =>
      waiting.length === 0
        ? rows
        : [...waiting, ...rows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)),
    [waiting, rows],
  );
  // The previous result stays on screen while a new filter loads; it is dimmed and announced as updating instead of flashing empty.
  const stale = list.isPlaceholderData;

  const setParam = (key: string, value: string, push = false) => {
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (value) n.set(key, value);
        else n.delete(key);
        return n;
      },
      { replace: !push },
    );
  };
  // react-router's functional `setParams` reads the URL of the last RENDER, so two changes before a render (a select and a search that was
  // still waiting for its pause, two quick clicks) would overwrite each other. The URL we pushed last is the base for the next change
  // until it has landed (or a moment has passed, e.g. the user navigated elsewhere in between).
  const pushed = useRef<{ url: URLSearchParams; at: number } | null>(null);
  const changeFilters = (patch: FilterPatch) => {
    const base = pushed.current && Date.now() - pushed.current.at < 1000 ? pushed.current.url : params;
    const next = writeFilters(base, patch);
    pushed.current = { url: next, at: Date.now() };
    setParams(next, { replace: true });
  };
  const clearFilters = () => changeFilters(Object.fromEntries(FILTER_PARAMS.map((k) => [k, undefined])));

  const columns: Array<Column<Row>> = [
    {
      key: 'amount',
      header: t('Amount'),
      align: 'right',
      className: 'num',
      cell: (p) =>
        p.status === 'waiting' ? (
          <span className="pay-amount">
            {money(p.amount, p.currency)} <span className="muted">{p.currency}</span>
          </span>
        ) : (
          <button
            type="button"
            className="link-btn pay-amount"
            onClick={() => setParam('payment', p.id, true)}
            aria-label={t('Open payment {id}, {amount}', { id: p.id, amount: money(p.amount, p.currency) })}
          >
            {money(p.amount, p.currency)} <span className="muted">{p.currency}</span>
          </button>
        ),
    },
    {
      key: 'status',
      header: t('Status'),
      cell: (p) =>
        p.status === 'waiting' ? (
          <div className="cell-stack">
            <PixStatusBadge status="pending" />
            <span className="muted small nowrap">{t('Expires {date}', { date: formatDateTime(p.expiresAt) })}</span>
          </div>
        ) : p.method === 'pix' && (p.pixStatus === 'med' || p.pixStatus === 'refund_requested') ? (
          <div className="cell-stack">
            <StatusBadge status={p.status} />
            <PixStatusBadge status={p.pixStatus} />
          </div>
        ) : (
          <StatusBadge status={p.status} />
        ),
    },
    { key: 'method', header: t('Method'), cell: (p) => <MethodCell method={p.method} brand={p.cardBrand} /> },
    {
      key: 'customer',
      header: t('Customer'),
      cell: (p) => (
        <div className="cell-stack">
          <span className="trunc">{p.customerEmail ? <Highlight text={p.customerEmail} query={filters.q} /> : '—'}</span>
          {p.description && (
            <span className="muted small trunc">
              <Highlight text={p.description} query={filters.q} />
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'date',
      header: (
        <span style={{ position: 'relative' }}>
          {t('Date')}
          <span className="sr-only"> {t('(newest first)')}</span> <span aria-hidden="true">↓</span>
        </span>
      ),
      cell: (p) => <span className="nowrap">{formatDateTime(p.createdAt)}</span>,
    },
  ];

  const empty = filtered ? (
    <EmptyState
      icon={null}
      title={t('No payments match your filters')}
      description={
        filters.q
          ? t('Nothing found for “{q}”. Check the spelling, use fewer words, or widen the other filters.', { q: filters.q })
          : t('Try a different status, currency, method or date range.')
      }
      action={<Button onClick={clearFilters}>{t('Clear filters')}</Button>}
    />
  ) : mode === 'live' ? (
    <EmptyState
      icon={null}
      title={t('Live payments will appear here')}
      description={t('Create a payment link or use the API. Once customers pay you in live mode, every payment shows up in this list.')}
      action={
        mayCreate && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            {t('Create payment')}
          </Button>
        )
      }
    />
  ) : (
    <EmptyState
      icon={null}
      title={t('No payments yet')}
      description={t('Create a payment, open its checkout link and pay with a test card to see how payments, fees and balances work.')}
      action={
        mayCreate && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            {t('Create payment')}
          </Button>
        )
      }
    />
  );

  const summary = resultsSummary({
    shown: rows.length,
    total: firstPage?.total,
    capped: firstPage?.totalCapped,
    hasMore: !!list.hasNextPage,
    filtered,
  });

  return (
    <>
      <PageHeader
        title={t('Payments')}
        subtitle={mode === 'test' ? t('Sandbox payments. No real money moves.') : t('Live payments from your customers.')}
        actions={
          <>
            <Button
              leftIcon={<Icon name="arrow" style={{ transform: 'rotate(90deg)' }} />}
              disabled={pixView || rows.length === 0}
              onClick={() => setExporting(true)}
            >
              {t('Export CSV')}
            </Button>
            {mayCreate && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                {t('Create payment')}
              </Button>
            )}
          </>
        }
      />

      <div className="stack">
        <PaymentFilterBar filters={filters} onChange={changeFilters} onClear={clearFilters} />

        {pixView ? (
          <PixChargesView
            mode={mode}
            filters={filters}
            onOpenPayment={(id) => setParam('payment', id, true)}
            // "Clear filters" inside the Pix list keeps you in it: only what narrowed the list goes
            onClear={() => changeFilters({ q: undefined, pixStatus: undefined, from: undefined, to: undefined })}
            onCreate={mayCreate ? () => setCreating(true) : undefined}
          />
        ) : list.isError && rows.length === 0 ? (
          <ErrorState
            error={list.error}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
            title={t('We could not load your payments')}
          />
        ) : (
          <>
            <div className={stale ? 'pay-results pay-stale' : 'pay-results'} aria-busy={list.isFetching && !list.isFetchingNextPage}>
              <DataTable
                caption={t('Payments')}
                columns={columns}
                rows={list.isPending || (stale && rows.length === 0) ? undefined : shownRows}
                loading={list.isPending || (stale && rows.length === 0)}
                rowKey={(p) => p.id}
                onRowClick={(p) => p.status !== 'waiting' && setParam('payment', p.id, true)}
                empty={empty}
              />
            </div>
            {list.isError && (
              <ErrorState error={list.error} onRetry={() => void list.fetchNextPage()} title={t('We could not load more payments')} />
            )}
            {/* One polite live region for the result count: it also covers "no match" (where the visible text is the empty state). */}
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
                        ? t('No payments match your filters')
                        : t('No payments')
                      : summary}
              </p>
              {rows.length > 0 && list.hasNextPage && (
                <Button
                  onClick={() => void list.fetchNextPage()}
                  loading={list.isFetchingNextPage}
                  loadingLabel={t('Loading more payments')}
                >
                  {t('Load more')}
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      <PaymentDrawer paymentId={selectedId} preview={rows.find((p) => p.id === selectedId)} onClose={() => setParam('payment', '')} />
      {mayCreate && (
        <CreatePaymentDialog open={creating} onClose={() => setCreating(false)} defaultCurrency={pixView ? 'BRL' : (currency ?? 'USD')} />
      )}
      <ExportDialog
        open={exporting}
        onClose={() => setExporting(false)}
        mode={mode}
        filters={filters}
        total={firstPage?.total}
        totalCapped={firstPage?.totalCapped}
      />
    </>
  );
}
