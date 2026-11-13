import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PAYMENT_STATUSES, type AdminPaymentDto, type Mode, type PaymentStatus } from '@cashew/shared';
import { Badge, Input, PageHeader, Segmented, Select, type Column } from '../../components/ui';
import { formatDateTime, money } from '../../lib/format';
import { MethodCell } from '../payments/MethodLogo';
import { STATUS_LABEL, StatusBadge } from '../payments/meta';
import { usePayments } from './api';
import { NothingFound, PagedTable, SearchField } from './components';
import { localDayToIso, useAdminTitle } from './hooks';
import { useStaff } from './session';

export function PaymentsPage() {
  useAdminTitle('Payments');
  const { can } = useStaff();
  const [mode, setMode] = useState<Mode>('live');
  const [status, setStatus] = useState<PaymentStatus | ''>('');
  const [currency, setCurrency] = useState<'USD' | 'EUR' | ''>('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const createdFrom = localDayToIso(from);
  const createdTo = localDayToIso(to, 1); // the end day is included: the range ends at the start of the next day
  const rangeError =
    createdFrom && createdTo && Date.parse(createdTo) <= Date.parse(createdFrom) ? 'The end date is before the start date' : undefined;

  const query = usePayments({
    mode,
    limit: 25,
    ...(status ? { status } : {}),
    ...(currency ? { currency } : {}),
    ...(q ? { q } : {}),
    ...(createdFrom && !rangeError ? { createdFrom } : {}),
    ...(createdTo && !rangeError ? { createdTo } : {}),
  });
  const filtered = !!(status || currency || q || from || to);

  const columns: Array<Column<AdminPaymentDto>> = [
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      className: 'num',
      cell: (p) => (
        <>
          {money(p.amount, p.currency)} <span className="muted">{p.currency}</span>
        </>
      ),
    },
    { key: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    { key: 'method', header: 'Method', cell: (p) => <MethodCell method={p.method} brand={p.cardBrand} /> },
    {
      key: 'merchant',
      header: 'Merchant',
      cell: (p) => (
        <div className="adm-cell">
          {can('merchants:read') ? (
            <Link to={`/admin/merchants/${encodeURIComponent(p.accountId)}`} className="adm-link trunc">
              {p.merchantEmail ?? p.accountId}
            </Link>
          ) : (
            <span className="trunc">{p.merchantEmail ?? p.accountId}</span>
          )}
          <span className="muted small mono trunc">{p.accountId}</span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      cell: (p) => (
        <div className="adm-cell">
          <span className="trunc">{p.customerEmail ?? '—'}</span>
          <span className="muted small mono trunc">{p.id}</span>
        </div>
      ),
    },
    {
      key: 'mode',
      header: 'Mode',
      cell: (p) => <Badge tone={p.mode === 'live' ? 'brand' : 'neutral'}>{p.mode === 'live' ? 'Live' : 'Test'}</Badge>,
    },
    { key: 'date', header: 'Date', cell: (p) => <span className="nowrap">{formatDateTime(p.createdAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Every payment on the platform. Search by payment id, customer e-mail, merchant e-mail or account id."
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
          <SearchField label="Search payments" placeholder="Search by id, customer or merchant" onChange={setQ} />
          <Select
            label="Status"
            hideLabel
            value={status}
            onChange={(e) => setStatus(e.target.value as PaymentStatus | '')}
            options={[{ value: '', label: 'All statuses' }, ...PAYMENT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL(s) }))]}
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
          <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} min={from || undefined} error={rangeError} />
        </div>
        <PagedTable
          query={query}
          caption={`${mode === 'live' ? 'Live' : 'Test'} payments`}
          noun="payments"
          columns={columns}
          rowKey={(p) => `${p.mode}:${p.id}`}
          empty={<NothingFound what="payments" filtered={filtered} />}
        />
      </div>
    </>
  );
}
