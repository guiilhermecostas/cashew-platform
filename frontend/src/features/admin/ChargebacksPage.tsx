import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CHARGEBACK_REASONS,
  CHARGEBACK_SOURCES,
  CHARGEBACK_STATUSES,
  parseMajorToMinor,
  type AdminChargebackDto,
  type ChargebackReason,
  type ChargebackSource,
  type ChargebackStatus,
  type Mode,
} from '@cashew/shared';
import { Badge, Button, Input, PageHeader, Segmented, Select, type Column } from '../../components/ui';
import { formatDateTime, money } from '../../lib/format';
import { useChargebacks } from './api';
import { NothingFound, PagedTable, Person, SearchField } from './components';
import { CB_ANSWER_LABEL, CB_REASON_LABEL, CB_SOURCE_LABEL, CB_STATUS_LABEL, CB_STATUS_TONE } from './chargebackLabels';
import { RegisterChargebackDialog } from './RegisterChargebackDialog';
import { localDayToIso, useAdminTitle } from './hooks';
import { useStaff } from './session';

type Tri = '' | 'true' | 'false';
const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{16,40}$/;

export const ChargebackStatusBadge = ({ c }: { c: Pick<AdminChargebackDto, 'status' | 'overdue'> }) => (
  <span className="row" style={{ gap: 6 }}>
    <Badge tone={CB_STATUS_TONE[c.status]}>{CB_STATUS_LABEL[c.status]}</Badge>
    {c.overdue && <Badge tone="bad">Overdue</Badge>}
  </span>
);

/** What the merchant answered, in one line for the list. */
export const answerSummary = (c: Pick<AdminChargebackDto, 'response' | 'status'>): string =>
  c.response ? `Yes · ${CB_ANSWER_LABEL[c.response.kind]}` : c.status === 'needs_response' ? 'Not yet' : '—';

/**
 * Every chargeback on the platform (ADR-0029): who it belongs to, whether the merchant answered, and what is overdue. Reading needs
 * `chargebacks:read`; registering one needs `chargebacks:manage`. What staff search for is personal data: filters never go into the URL,
 * except the merchant account id that a link from the merchant page brings.
 */
export function ChargebacksPage() {
  useAdminTitle('Chargebacks');
  const { can } = useStaff();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<Mode>('live');
  const [status, setStatus] = useState<ChargebackStatus | ''>('');
  const [reason, setReason] = useState<ChargebackReason | ''>('');
  const [source, setSource] = useState<ChargebackSource | ''>('');
  const [answered, setAnswered] = useState<Tri>('');
  const [overdue, setOverdue] = useState<Tri>('');
  const [currency, setCurrency] = useState<'USD' | 'EUR' | ''>('');
  const [accountId, setAccountId] = useState(params.get('accountId') ?? '');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [registering, setRegistering] = useState(false);

  const openedFrom = localDayToIso(from);
  const openedTo = localDayToIso(to, 1); // the end day is included
  const rangeError =
    openedFrom && openedTo && Date.parse(openedTo) <= Date.parse(openedFrom) ? 'The end date is before the start date' : undefined;
  const minMinor = min.trim() ? parseMajorToMinor(min) : null;
  const maxMinor = max.trim() ? parseMajorToMinor(max) : null;
  const minError = min.trim() && minMinor === null ? 'Enter an amount like 25.00' : undefined;
  const maxError = max.trim() && maxMinor === null ? 'Enter an amount like 250.00' : undefined;
  const amountError = minMinor !== null && maxMinor !== null && maxMinor < minMinor ? 'The maximum is below the minimum' : undefined;
  const accountError = accountId.trim() && !ACCOUNT_ID.test(accountId.trim()) ? 'Not a valid account id (acct_…)' : undefined;

  const query = useChargebacks({
    mode,
    limit: 25,
    ...(status ? { status } : {}),
    ...(reason ? { reason } : {}),
    ...(source ? { source } : {}),
    ...(answered ? { answered: answered === 'true' } : {}),
    ...(overdue ? { overdue: overdue === 'true' } : {}),
    ...(currency ? { currency } : {}),
    ...(accountId.trim() && !accountError ? { accountId: accountId.trim() } : {}),
    ...(q ? { q } : {}),
    ...(openedFrom && !rangeError ? { openedFrom } : {}),
    ...(openedTo && !rangeError ? { openedTo } : {}),
    ...(minMinor !== null && !amountError ? { minAmount: minMinor } : {}),
    ...(maxMinor !== null && !amountError ? { maxAmount: maxMinor } : {}),
  });
  const filtered = !!(status || reason || source || answered || overdue || currency || accountId || q || from || to || min || max);

  const columns: Array<Column<AdminChargebackDto>> = [
    {
      key: 'chargeback',
      header: 'Chargeback',
      cell: (c) => (
        <Link to={`/admin/chargebacks/${encodeURIComponent(c.id)}`} className="adm-link" aria-label={`Open chargeback ${c.id}`}>
          <div className="adm-cell">
            <span className="mono trunc">{c.id}</span>
            <span className="muted small nowrap">Opened {formatDateTime(c.openedAt)}</span>
          </div>
        </Link>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      cell: (c) =>
        can('merchants:read') ? (
          <Link
            to={`/admin/merchants/${encodeURIComponent(c.accountId)}`}
            className="adm-link"
            aria-label={`Open merchant ${c.merchantName}`}
          >
            <Person name={c.merchantName || c.accountId} email={c.merchantEmail} />
          </Link>
        ) : (
          <Person name={c.merchantName || c.accountId} email={c.merchantEmail} />
        ),
    },
    {
      key: 'customer',
      header: 'Customer',
      cell: (c) => (
        <div className="adm-cell">
          <span className="trunc">{c.payment.customerEmail ?? '—'}</span>
          <span className="muted small mono trunc">{c.payment.id}</span>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      className: 'num',
      cell: (c) => (
        <>
          {money(c.amount, c.currency)} <span className="muted">{c.currency}</span>
        </>
      ),
    },
    { key: 'reason', header: 'Reason', cell: (c) => CB_REASON_LABEL[c.reason] },
    { key: 'status', header: 'Status', cell: (c) => <ChargebackStatusBadge c={c} /> },
    { key: 'answered', header: 'Answered', cell: (c) => answerSummary(c) },
    {
      key: 'respondBy',
      header: 'Respond by',
      cell: (c) => <span className="nowrap">{c.status === 'needs_response' ? formatDateTime(c.respondBy) : '—'}</span>,
    },
    { key: 'source', header: 'Source', cell: (c) => CB_SOURCE_LABEL[c.source] },
  ];

  return (
    <>
      <PageHeader
        title="Chargebacks"
        subtitle="Payments customers disputed, who they belong to and what the merchant answered. Every chargeback must be answered."
        actions={
          can('chargebacks:manage') ? (
            <Button variant="primary" onClick={() => setRegistering(true)}>
              Register a chargeback
            </Button>
          ) : undefined
        }
      />
      <div className="stack">
        <div className="adm-filters">
          <Segmented<Mode>
            label="Environment"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'live', label: 'Live' },
              { value: 'test', label: 'Test' },
            ]}
          />
          <SearchField
            label="Search chargebacks"
            placeholder="Customer or merchant e-mail, payment, chargeback or account id"
            onChange={setQ}
          />
          <Select
            label="Status"
            hideLabel
            value={status}
            onChange={(e) => setStatus(e.target.value as ChargebackStatus | '')}
            options={[{ value: '', label: 'All statuses' }, ...CHARGEBACK_STATUSES.map((s) => ({ value: s, label: CB_STATUS_LABEL[s] }))]}
          />
          <Select
            label="Reason"
            hideLabel
            value={reason}
            onChange={(e) => setReason(e.target.value as ChargebackReason | '')}
            options={[{ value: '', label: 'All reasons' }, ...CHARGEBACK_REASONS.map((r) => ({ value: r, label: CB_REASON_LABEL[r] }))]}
          />
          <Select
            label="Source"
            hideLabel
            value={source}
            onChange={(e) => setSource(e.target.value as ChargebackSource | '')}
            options={[{ value: '', label: 'All sources' }, ...CHARGEBACK_SOURCES.map((s) => ({ value: s, label: CB_SOURCE_LABEL[s] }))]}
          />
          <Select
            label="Answered"
            hideLabel
            value={answered}
            onChange={(e) => setAnswered(e.target.value as Tri)}
            options={[
              { value: '', label: 'Answered or not' },
              { value: 'true', label: 'Answered' },
              { value: 'false', label: 'Not answered' },
            ]}
          />
          <Select
            label="Overdue"
            hideLabel
            value={overdue}
            onChange={(e) => setOverdue(e.target.value as Tri)}
            options={[
              { value: '', label: 'Overdue or not' },
              { value: 'true', label: 'Overdue' },
              { value: 'false', label: 'Not overdue' },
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
          <Input label="Opened from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          <Input
            label="Opened to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            min={from || undefined}
            error={rangeError}
          />
          <Input
            label="Minimum amount"
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            error={minError ?? amountError}
          />
          <Input label="Maximum amount" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} error={maxError} />
        </div>
        <PagedTable
          query={query}
          caption={`${mode === 'live' ? 'Live' : 'Test'} chargebacks`}
          noun="chargebacks"
          columns={columns}
          rowKey={(c) => c.id}
          empty={<NothingFound what="chargebacks" filtered={filtered} />}
        />
      </div>
      <RegisterChargebackDialog open={registering} onClose={() => setRegistering(false)} />
    </>
  );
}
