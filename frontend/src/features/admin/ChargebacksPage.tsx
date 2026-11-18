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
import { Badge, Button, EmptyState, Input, PageHeader, Segmented, Select, type Column } from '../../components/ui';
import { t } from '../../i18n';
import { formatDateTime, money } from '../../lib/format';
import { useChargebacks } from './api';
import { PagedTable, Person, SearchField } from './components';
import { CB_ANSWER_LABEL, CB_REASON_LABEL, CB_SOURCE_LABEL, CB_STATUS_LABEL, CB_STATUS_TONE } from './chargebackLabels';
import { RegisterChargebackDialog } from './RegisterChargebackDialog';
import { localDayToIso, useAdminTitle } from './hooks';
import { useStaff } from './session';

type Tri = '' | 'true' | 'false';
const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{16,40}$/;

export const ChargebackStatusBadge = ({ c }: { c: Pick<AdminChargebackDto, 'status' | 'overdue'> }) => (
  <span className="row" style={{ gap: 6 }}>
    <Badge tone={CB_STATUS_TONE[c.status]}>{t(CB_STATUS_LABEL[c.status])}</Badge>
    {c.overdue && <Badge tone="bad">{t('Overdue')}</Badge>}
  </span>
);

/** What the merchant answered, in one line for the list. */
export const answerSummary = (c: Pick<AdminChargebackDto, 'response' | 'status'>): string =>
  c.response ? t('Yes · {answer}', { answer: t(CB_ANSWER_LABEL[c.response.kind]) }) : c.status === 'needs_response' ? t('Not yet') : '—';

/**
 * Every chargeback on the platform (ADR-0029): who it belongs to, whether the merchant answered, and what is overdue. Reading needs
 * `chargebacks:read`; registering one needs `chargebacks:manage`. What staff search for is personal data: filters never go into the URL,
 * except the merchant account id that a link from the merchant page brings.
 */
export function ChargebacksPage() {
  useAdminTitle(t('Chargebacks'));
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
    openedFrom && openedTo && Date.parse(openedTo) <= Date.parse(openedFrom) ? t('The end date is before the start date') : undefined;
  const minMinor = min.trim() ? parseMajorToMinor(min) : null;
  const maxMinor = max.trim() ? parseMajorToMinor(max) : null;
  const minError = min.trim() && minMinor === null ? t('Enter an amount like 25.00') : undefined;
  const maxError = max.trim() && maxMinor === null ? t('Enter an amount like 250.00') : undefined;
  const amountError = minMinor !== null && maxMinor !== null && maxMinor < minMinor ? t('The maximum is below the minimum') : undefined;
  const accountError = accountId.trim() && !ACCOUNT_ID.test(accountId.trim()) ? t('Not a valid account id (acct_…)') : undefined;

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
      header: t('Chargeback'),
      cell: (c) => (
        <Link
          to={`/admin/chargebacks/${encodeURIComponent(c.id)}`}
          className="adm-link"
          aria-label={t('Open chargeback {id}', { id: c.id })}
        >
          <div className="adm-cell">
            <span className="mono trunc">{c.id}</span>
            <span className="muted small nowrap">{t('Opened {when}', { when: formatDateTime(c.openedAt) })}</span>
          </div>
        </Link>
      ),
    },
    {
      key: 'merchant',
      header: t('Merchant'),
      cell: (c) =>
        can('merchants:read') ? (
          <Link
            to={`/admin/merchants/${encodeURIComponent(c.accountId)}`}
            className="adm-link"
            aria-label={t('Open merchant {name}', { name: c.merchantName })}
          >
            <Person name={c.merchantName || c.accountId} email={c.merchantEmail} />
          </Link>
        ) : (
          <Person name={c.merchantName || c.accountId} email={c.merchantEmail} />
        ),
    },
    {
      key: 'customer',
      header: t('Customer'),
      cell: (c) => (
        <div className="adm-cell">
          <span className="trunc">{c.payment.customerEmail ?? '—'}</span>
          <span className="muted small mono trunc">{c.payment.id}</span>
        </div>
      ),
    },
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
    { key: 'reason', header: t('Reason'), cell: (c) => t(CB_REASON_LABEL[c.reason]) },
    { key: 'status', header: t('Status'), cell: (c) => <ChargebackStatusBadge c={c} /> },
    { key: 'answered', header: t('Answered'), cell: (c) => answerSummary(c) },
    {
      key: 'respondBy',
      header: t('Respond by'),
      cell: (c) => <span className="nowrap">{c.status === 'needs_response' ? formatDateTime(c.respondBy) : '—'}</span>,
    },
    { key: 'source', header: t('Source'), cell: (c) => t(CB_SOURCE_LABEL[c.source]) },
  ];

  return (
    <>
      <PageHeader
        title={t('Chargebacks')}
        subtitle={t('Payments customers disputed, who they belong to and what the merchant answered. Every chargeback must be answered.')}
        actions={
          can('chargebacks:manage') ? (
            <Button variant="primary" onClick={() => setRegistering(true)}>
              {t('Register a chargeback')}
            </Button>
          ) : undefined
        }
      />
      <div className="stack">
        <div className="adm-filters">
          <Segmented<Mode>
            label={t('Environment')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'live', label: t('Live') },
              { value: 'test', label: t('Test') },
            ]}
          />
          <SearchField
            label={t('Search chargebacks')}
            placeholder={t('Customer or merchant e-mail, payment, chargeback or account id')}
            onChange={setQ}
          />
          <Select
            label={t('Status')}
            hideLabel
            value={status}
            onChange={(e) => setStatus(e.target.value as ChargebackStatus | '')}
            options={[
              { value: '', label: t('All statuses') },
              ...CHARGEBACK_STATUSES.map((s) => ({ value: s, label: t(CB_STATUS_LABEL[s]) })),
            ]}
          />
          <Select
            label={t('Reason')}
            hideLabel
            value={reason}
            onChange={(e) => setReason(e.target.value as ChargebackReason | '')}
            options={[
              { value: '', label: t('All reasons') },
              ...CHARGEBACK_REASONS.map((r) => ({ value: r, label: t(CB_REASON_LABEL[r]) })),
            ]}
          />
          <Select
            label={t('Source')}
            hideLabel
            value={source}
            onChange={(e) => setSource(e.target.value as ChargebackSource | '')}
            options={[
              { value: '', label: t('All sources') },
              ...CHARGEBACK_SOURCES.map((s) => ({ value: s, label: t(CB_SOURCE_LABEL[s]) })),
            ]}
          />
          <Select
            label={t('Answered')}
            hideLabel
            value={answered}
            onChange={(e) => setAnswered(e.target.value as Tri)}
            options={[
              { value: '', label: t('Answered or not') },
              { value: 'true', label: t('Answered') },
              { value: 'false', label: t('Not answered') },
            ]}
          />
          <Select
            label={t('Overdue')}
            hideLabel
            value={overdue}
            onChange={(e) => setOverdue(e.target.value as Tri)}
            options={[
              { value: '', label: t('Overdue or not') },
              { value: 'true', label: t('Overdue') },
              { value: 'false', label: t('Not overdue') },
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
          <Input label={t('Opened from')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          <Input
            label={t('Opened to')}
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            min={from || undefined}
            error={rangeError}
          />
          <Input
            label={t('Minimum amount')}
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            error={minError ?? amountError}
          />
          <Input label={t('Maximum amount')} inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} error={maxError} />
        </div>
        <PagedTable
          query={query}
          caption={mode === 'live' ? t('Live chargebacks') : t('Test chargebacks')}
          noun={t('chargebacks')}
          columns={columns}
          rowKey={(c) => c.id}
          empty={
            <EmptyState
              icon={null}
              title={filtered ? t('No chargebacks match your filters') : t('No chargebacks yet')}
              description={filtered ? t('Try a different search or clear a filter.') : undefined}
            />
          }
        />
      </div>
      <RegisterChargebackDialog open={registering} onClose={() => setRegistering(false)} />
    </>
  );
}
