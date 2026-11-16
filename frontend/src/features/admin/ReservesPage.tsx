import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RESERVE_STATUSES, parseMajorToMinor, type AdminReserveDto, type ReserveStatus } from '@cashew/shared';
import { Badge, Button, Input, PageHeader, Select, type Column } from '../../components/ui';
import { formatDate, formatDateTime, money } from '../../lib/format';
import { useReserves } from './api';
import { KpiTile, NothingFound, PagedTable, Person, SearchField } from './components';
import { ReserveReleaseDialog, type ReleaseTarget } from './ReserveReleaseDialog';
import { RESERVE_STATUS_LABEL, RESERVE_STATUS_TONE, formatPercent } from './reserveLabels';
import { localDayToIso, useAdminTitle } from './hooks';
import { useStaff } from './session';

type Tri = '' | 'true' | 'false';
const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{16,40}$/;

/** The status, plus "Locked" when the merchant's reserve is locked permanently (fraud). */
export const ReserveStatusBadge = ({ r }: { r: Pick<AdminReserveDto, 'status' | 'locked'> }) => (
  <span className="row" style={{ gap: 6 }}>
    <Badge tone={RESERVE_STATUS_TONE[r.status]}>{RESERVE_STATUS_LABEL[r.status]}</Badge>
    {r.locked && <Badge tone="bad">Locked</Badge>}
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
  useAdminTitle('Reserves');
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
  const rangeError = soldFrom && soldTo && Date.parse(soldTo) <= Date.parse(soldFrom) ? 'The end date is before the start date' : undefined;
  const minMinor = min.trim() ? parseMajorToMinor(min) : null;
  const maxMinor = max.trim() ? parseMajorToMinor(max) : null;
  const minError = min.trim() && minMinor === null ? 'Enter an amount like 25.00' : undefined;
  const maxError = max.trim() && maxMinor === null ? 'Enter an amount like 250.00' : undefined;
  const amountError = minMinor !== null && maxMinor !== null && maxMinor < minMinor ? 'The maximum is below the minimum' : undefined;
  const accountError = accountId.trim() && !ACCOUNT_ID.test(accountId.trim()) ? 'Not a valid account id (acct_…)' : undefined;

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
      header: 'Sale',
      cell: (r) => (
        <Link to={`/admin/reserves/${encodeURIComponent(r.id)}`} className="adm-link" aria-label={`Open reserve of sale ${r.paymentId}`}>
          <div className="adm-cell">
            <span className="mono trunc">{r.paymentId}</span>
            <span className="muted small nowrap">{formatDateTime(r.createdAt)}</span>
          </div>
        </Link>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      cell: (r) =>
        can('merchants:read') ? (
          <Link
            to={`/admin/merchants/${encodeURIComponent(r.accountId)}`}
            className="adm-link"
            aria-label={`Open merchant ${r.merchantName}`}
          >
            <Person name={r.merchantName || r.accountId} email={r.merchantEmail} />
          </Link>
        ) : (
          <Person name={r.merchantName || r.accountId} email={r.merchantEmail} />
        ),
    },
    {
      key: 'sale-amount',
      header: 'Sale amount',
      align: 'right',
      className: 'num nowrap',
      cell: (r) => money(r.saleAmount, r.currency),
    },
    { key: 'percent', header: 'Percent', align: 'right', className: 'num nowrap', cell: (r) => formatPercent(r.percentBps) },
    { key: 'retained', header: 'Retained', align: 'right', className: 'num', cell: (r) => money(r.amount, r.currency) },
    { key: 'held', header: 'Still held', align: 'right', className: 'num', cell: (r) => money(r.held, r.currency) },
    { key: 'released', header: 'Released', align: 'right', className: 'num', cell: (r) => money(r.released, r.currency) },
    { key: 'status', header: 'Status', cell: (r) => <ReserveStatusBadge r={r} /> },
    {
      key: 'releaseOn',
      header: 'Release on',
      cell: (r) => (
        <span className="row nowrap" style={{ gap: 6 }}>
          {formatDate(r.releaseOn)}
          {isOverdue(r) && <Badge tone="bad">Overdue</Badge>}
        </span>
      ),
    },
    ...(mayManage
      ? [
          {
            key: 'action',
            header: <span className="sr-only">Action</span>,
            align: 'right' as const,
            cell: (r: AdminReserveDto) =>
              r.held > 0 && !r.locked ? (
                <Button
                  size="sm"
                  onClick={() => setReleasing({ kind: 'reserve', reserve: r })}
                  aria-label={`Release the reserve of sale ${r.paymentId}`}
                >
                  Release
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Reserves"
        subtitle="Money held back from live sales, which sale it came from and for which merchant. It is released on schedule, or by staff."
      />
      <div className="stack">
        <section aria-label="Held now" className="adm-tiles adm-tiles-3">
          {totals && totals.length > 0 ? (
            totals.map((t) => (
              <KpiTile
                key={t.currency}
                label={`Held now · ${t.currency}`}
                value={money(t.held, t.currency)}
                caption={`${t.count} ${t.count === 1 ? 'reserve' : 'reserves'}${filtered ? ', matching your filters' : ''}`}
              />
            ))
          ) : (
            <KpiTile
              label="Held now"
              value="—"
              caption={query.isPending ? 'Loading…' : filtered ? 'Nothing is held with these filters' : 'Nothing is held right now'}
              loading={query.isPending}
            />
          )}
        </section>
        <div className="adm-filters">
          <SearchField label="Search reserves" placeholder="Merchant e-mail, account, payment or reserve id" onChange={setQ} />
          <Select
            label="Status"
            hideLabel
            value={status}
            onChange={(e) => setStatus(e.target.value as ReserveStatus | '')}
            options={[{ value: '', label: 'All statuses' }, ...RESERVE_STATUSES.map((s) => ({ value: s, label: RESERVE_STATUS_LABEL[s] }))]}
          />
          <Select
            label="Open"
            hideLabel
            value={open}
            onChange={(e) => setOpen(e.target.value as Tri)}
            options={[
              { value: '', label: 'Open or closed' },
              { value: 'true', label: 'Open: still held' },
              { value: 'false', label: 'Closed: nothing held' },
            ]}
          />
          <Select
            label="Currency"
            hideLabel
            value={currency}
            onChange={(e) => setCurrency(e.target.value as 'USD' | 'EUR' | '')}
            options={[
              { value: '', label: 'All currencies' },
              { value: 'USD', label: 'USD' },
              { value: 'EUR', label: 'EUR' },
            ]}
          />
          <Input
            label="Merchant account id"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            placeholder="acct_…"
            autoComplete="off"
            spellCheck={false}
            error={accountError}
          />
          <Input label="Sold from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          <Input
            label="Sold to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            min={from || undefined}
            error={rangeError}
          />
          <Input
            label="Minimum retained"
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            error={minError ?? amountError}
          />
          <Input label="Maximum retained" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} error={maxError} />
        </div>
        <PagedTable
          query={query}
          caption="Reserves"
          noun="reserves"
          columns={columns}
          rowKey={(r) => r.id}
          empty={<NothingFound what="reserves" filtered={filtered} />}
        />
      </div>
      <ReserveReleaseDialog target={releasing} onClose={() => setReleasing(null)} />
    </>
  );
}
