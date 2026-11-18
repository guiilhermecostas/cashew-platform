import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RESERVE_STATUSES, parseMajorToMinor, type AdminReserveDto, type ReserveStatus } from '@cashew/shared';
import { Badge, Button, EmptyState, Input, PageHeader, Select, type Column } from '../../components/ui';
import { t, tc, tn } from '../../i18n';
import { formatDate, formatDateTime, money } from '../../lib/format';
import { useReserves } from './api';
import { KpiTile, PagedTable, Person, SearchField } from './components';
import { ReserveReleaseDialog, type ReleaseTarget } from './ReserveReleaseDialog';
import { RESERVE_STATUS_LABEL, RESERVE_STATUS_TONE, formatPercent } from './reserveLabels';
import { localDayToIso, useAdminTitle } from './hooks';
import { useStaff } from './session';

type Tri = '' | 'true' | 'false';
const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{16,40}$/;

/** The status, plus "Locked" when the merchant's reserve is locked permanently (fraud). */
export const ReserveStatusBadge = ({ r }: { r: Pick<AdminReserveDto, 'status' | 'locked'> }) => (
  <span className="row" style={{ gap: 6 }}>
    <Badge tone={RESERVE_STATUS_TONE[r.status]}>{t(RESERVE_STATUS_LABEL[r.status])}</Badge>
    {r.locked && <Badge tone="bad">{t('Locked')}</Badge>}
  </span>
);

/** Still held after its date: the platform releases it within minutes, unless a chargeback is open or the reserve is locked. */
export const isOverdue = (r: Pick<AdminReserveDto, 'held' | 'releaseOn'>, now = Date.now()) => r.held > 0 && Date.parse(r.releaseOn) < now;

/**
 * Every reserve on the platform (ADR-0030): which sale held money back, when, and for which merchant. Reading needs `reserves:read`; releasing needs
 * `reserves:manage` and a fresh authenticator code. What staff search for is personal data: filters never go into the URL, except the merchant
 * account id that a link from the merchant page brings.
 */
export function ReservesPage() {
  useAdminTitle(t('Reserves'));
  const { can } = useStaff();
  const [params] = useSearchParams();
  const [status, setStatus] = useState<ReserveStatus | ''>('');
  const [open, setOpen] = useState<Tri>('');
  const [currency, setCurrency] = useState<'USD' | 'EUR' | ''>('');
  const [accountId, setAccountId] = useState(params.get('accountId') ?? '');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [releasing, setReleasing] = useState<ReleaseTarget | null>(null);

  const soldFrom = localDayToIso(from);
  const soldTo = localDayToIso(to, 1); // the end day is included
  const rangeError =
    soldFrom && soldTo && Date.parse(soldTo) <= Date.parse(soldFrom) ? t('The end date is before the start date') : undefined;
  const minMinor = min.trim() ? parseMajorToMinor(min) : null;
  const maxMinor = max.trim() ? parseMajorToMinor(max) : null;
  const minError = min.trim() && minMinor === null ? t('Enter an amount like 25.00') : undefined;
  const maxError = max.trim() && maxMinor === null ? t('Enter an amount like 250.00') : undefined;
  const amountError = minMinor !== null && maxMinor !== null && maxMinor < minMinor ? t('The maximum is below the minimum') : undefined;
  const accountError = accountId.trim() && !ACCOUNT_ID.test(accountId.trim()) ? t('Not a valid account id (acct_…)') : undefined;

  const query = useReserves({
    limit: 25,
    ...(status ? { status } : {}),
    ...(open ? { open: open === 'true' } : {}),
    ...(currency ? { currency } : {}),
    ...(accountId.trim() && !accountError ? { accountId: accountId.trim() } : {}),
    ...(q ? { q } : {}),
    ...(soldFrom && !rangeError ? { from: soldFrom } : {}),
    ...(soldTo && !rangeError ? { to: soldTo } : {}),
    ...(minMinor !== null && !amountError ? { minAmount: minMinor } : {}),
    ...(maxMinor !== null && !amountError ? { maxAmount: maxMinor } : {}),
  });
  const filtered = !!(status || open || currency || accountId || q || from || to || min || max);
  const totals = query.data?.pages[0]?.totals;
  const mayManage = can('reserves:manage');

  const columns: Array<Column<AdminReserveDto>> = [
    {
      key: 'sale',
      header: t('Sale'),
      cell: (r) => (
        <Link
          to={`/admin/reserves/${encodeURIComponent(r.id)}`}
          className="adm-link"
          aria-label={t('Open reserve of sale {id}', { id: r.paymentId })}
        >
          <div className="adm-cell">
            <span className="mono trunc">{r.paymentId}</span>
            <span className="muted small nowrap">{formatDateTime(r.createdAt)}</span>
          </div>
        </Link>
      ),
    },
    {
      key: 'merchant',
      header: t('Merchant'),
      cell: (r) =>
        can('merchants:read') ? (
          <Link
            to={`/admin/merchants/${encodeURIComponent(r.accountId)}`}
            className="adm-link"
            aria-label={t('Open merchant {name}', { name: r.merchantName })}
          >
            <Person name={r.merchantName || r.accountId} email={r.merchantEmail} />
          </Link>
        ) : (
          <Person name={r.merchantName || r.accountId} email={r.merchantEmail} />
        ),
    },
    {
      key: 'sale-amount',
      header: t('Sale amount'),
      align: 'right',
      className: 'num nowrap',
      cell: (r) => money(r.saleAmount, r.currency),
    },
    { key: 'percent', header: t('Percent'), align: 'right', className: 'num nowrap', cell: (r) => formatPercent(r.percentBps) },
    { key: 'retained', header: t('Retained'), align: 'right', className: 'num', cell: (r) => money(r.amount, r.currency) },
    { key: 'held', header: t('Still held'), align: 'right', className: 'num', cell: (r) => money(r.held, r.currency) },
    { key: 'released', header: t('Released'), align: 'right', className: 'num', cell: (r) => money(r.released, r.currency) },
    { key: 'status', header: t('Status'), cell: (r) => <ReserveStatusBadge r={r} /> },
    {
      key: 'releaseOn',
      header: t('Release on'),
      cell: (r) => (
        <span className="row nowrap" style={{ gap: 6 }}>
          {formatDate(r.releaseOn)}
          {isOverdue(r) && <Badge tone="bad">{t('Overdue')}</Badge>}
        </span>
      ),
    },
    ...(mayManage
      ? [
          {
            key: 'action',
            header: <span className="sr-only">{t('Action')}</span>,
            align: 'right' as const,
            cell: (r: AdminReserveDto) =>
              r.held > 0 && !r.locked ? (
                <Button
                  size="sm"
                  onClick={() => setReleasing({ kind: 'reserve', reserve: r })}
                  aria-label={t('Release the reserve of sale {id}', { id: r.paymentId })}
                >
                  {t('Release')}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t('Reserves')}
        subtitle={t(
          'Money held back from live sales, which sale it came from and for which merchant. It is released on schedule, or by staff.',
        )}
      />
      <div className="stack">
        <section aria-label={t('Held now')} className="adm-tiles adm-tiles-3">
          {totals && totals.length > 0 ? (
            totals.map((tot) => (
              <KpiTile
                key={tot.currency}
                label={t('Held now · {currency}', { currency: tot.currency })}
                value={money(tot.held, tot.currency)}
                caption={
                  filtered
                    ? tn(tot.count, '{n} reserve, matching your filters', '{n} reserves, matching your filters')
                    : tn(tot.count, '{n} reserve', '{n} reserves')
                }
              />
            ))
          ) : (
            <KpiTile
              label={t('Held now')}
              value="—"
              caption={
                query.isPending ? t('Loading…') : filtered ? t('Nothing is held with these filters') : t('Nothing is held right now')
              }
              loading={query.isPending}
            />
          )}
        </section>
        <div className="adm-filters">
          <SearchField label={t('Search reserves')} placeholder={t('Merchant e-mail, account, payment or reserve id')} onChange={setQ} />
          <Select
            label={t('Status')}
            hideLabel
            value={status}
            onChange={(e) => setStatus(e.target.value as ReserveStatus | '')}
            options={[
              { value: '', label: t('All statuses') },
              ...RESERVE_STATUSES.map((s) => ({ value: s, label: t(RESERVE_STATUS_LABEL[s]) })),
            ]}
          />
          <Select
            label={tc('reserve filter', 'Open')}
            hideLabel
            value={open}
            onChange={(e) => setOpen(e.target.value as Tri)}
            options={[
              { value: '', label: t('Open or closed') },
              { value: 'true', label: t('Open: still held') },
              { value: 'false', label: t('Closed: nothing held') },
            ]}
          />
          <Select
            label={t('Currency')}
            hideLabel
            value={currency}
            onChange={(e) => setCurrency(e.target.value as 'USD' | 'EUR' | '')}
            options={[
              { value: '', label: t('All currencies') },
              { value: 'USD', label: 'USD' },
              { value: 'EUR', label: 'EUR' },
            ]}
          />
          <Input
            label={t('Merchant account id')}
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            placeholder="acct_…"
            autoComplete="off"
            spellCheck={false}
            error={accountError}
          />
          <Input label={t('Sold from')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          <Input
            label={t('Sold to')}
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            min={from || undefined}
            error={rangeError}
          />
          <Input
            label={t('Minimum retained')}
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            error={minError ?? amountError}
          />
          <Input label={t('Maximum retained')} inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} error={maxError} />
        </div>
        <PagedTable
          query={query}
          caption={t('Reserves')}
          noun={t('reserves')}
          columns={columns}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              icon={null}
              title={filtered ? t('No reserves match your filters') : t('No reserves yet')}
              description={filtered ? t('Try a different search or clear a filter.') : undefined}
            />
          }
        />
      </div>
      <ReserveReleaseDialog target={releasing} onClose={() => setReleasing(null)} />
    </>
  );
}
