import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CURRENCIES,
  PAYMENT_STATUSES,
  type AdminPaymentDto,
  type AdminPixChargeDto,
  type Currency,
  type Mode,
  type PaymentStatus,
} from '@cashew/shared';
import { Badge, Input, PageHeader, Segmented, Select, type Column } from '../../components/ui';
import { formatDateTime, money } from '../../lib/format';
import { t } from '../../i18n';
import { MethodCell } from '../payments/MethodLogo';
import { STATUS_LABEL, StatusBadge } from '../payments/meta';
import { PixStatusBadge } from '../payments/pixMeta';
import { usePayments, usePixCharges } from './api';
import { NothingFound, PagedTable, SearchField } from './components';
import { localDayToIso, useAdminTitle } from './hooks';
import { useStaff } from './session';

export function PaymentsPage() {
  useAdminTitle(t('Payments'));
  const { can } = useStaff();
  const [mode, setMode] = useState<Mode>('live');
  const [status, setStatus] = useState<PaymentStatus | ''>('');
  const [currency, setCurrency] = useState<Currency | ''>('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const createdFrom = localDayToIso(from);
  const createdTo = localDayToIso(to, 1); // the end day is included: the range ends at the start of the next day
  const rangeError =
    createdFrom && createdTo && Date.parse(createdTo) <= Date.parse(createdFrom) ? t('The end date is before the start date') : undefined;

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
  // Pix codes that never became a payment (waiting, or expired): shown above, because what the partner reports as approved may sit here when we have not
  // heard of the payment. A filter that cannot match them (a payment status, another currency) leaves them out.
  const showPix = !status && (!currency || currency === 'BRL');
  const pixQuery = usePixCharges(
    {
      mode,
      limit: 25,
      ...(q ? { q } : {}),
      ...(createdFrom && !rangeError ? { createdFrom } : {}),
      ...(createdTo && !rangeError ? { createdTo } : {}),
    },
    showPix,
  );
  const pixRows = pixQuery.data?.pages.flatMap((p) => p.data) ?? [];

  const columns: Array<Column<AdminPaymentDto>> = [
    {
      key: 'amount',
      header: t('Amount'),
      align: 'right',
      className: 'num',
      cell: (p) => (
        <>
          {money(p.amount, p.currency)} <span className="muted">{p.currency}</span>
        </>
      ),
    },
    { key: 'status', header: t('Status'), cell: (p) => <StatusBadge status={p.status} /> },
    { key: 'method', header: t('Method'), cell: (p) => <MethodCell method={p.method} brand={p.cardBrand} /> },
    {
      key: 'merchant',
      header: t('Merchant'),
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
      header: t('Customer'),
      cell: (p) => (
        <div className="adm-cell">
          <span className="trunc">{p.customerEmail ?? '—'}</span>
          <span className="muted small mono trunc">{p.id}</span>
          {p.providerRef && <span className="muted small mono trunc">{t('Processor ref: {ref}', { ref: p.providerRef })}</span>}
        </div>
      ),
    },
    {
      key: 'mode',
      header: t('Mode'),
      cell: (p) => <Badge tone={p.mode === 'live' ? 'brand' : 'neutral'}>{p.mode === 'live' ? t('Live') : t('Test')}</Badge>,
    },
    { key: 'date', header: t('Date'), cell: (p) => <span className="nowrap">{formatDateTime(p.createdAt)}</span> },
  ];

  const pixColumns: Array<Column<AdminPixChargeDto>> = [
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
    {
      key: 'status',
      header: t('Status'),
      cell: (c) => (
        <div className="adm-cell">
          <PixStatusBadge status={c.pixStatus} />
          <span className="muted small nowrap">
            {c.pixStatus === 'pending' ? t('Expires {date}', { date: formatDateTime(c.expiresAt) }) : formatDateTime(c.expiresAt)}
          </span>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: t('Merchant'),
      cell: (c) => (
        <div className="adm-cell">
          {can('merchants:read') ? (
            <Link to={`/admin/merchants/${encodeURIComponent(c.accountId)}`} className="adm-link trunc">
              {c.merchantEmail ?? c.accountId}
            </Link>
          ) : (
            <span className="trunc">{c.merchantEmail ?? c.accountId}</span>
          )}
          <span className="muted small mono trunc">{c.accountId}</span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: t('Customer'),
      cell: (c) => (
        <div className="adm-cell">
          <span className="trunc">{c.customerEmail ?? '—'}</span>
          <span className="muted small mono trunc">{c.id}</span>
          {c.providerRef && <span className="muted small mono trunc">{t('Processor ref: {ref}', { ref: c.providerRef })}</span>}
        </div>
      ),
    },
    { key: 'date', header: t('Date'), cell: (c) => <span className="nowrap">{formatDateTime(c.createdAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        title={t('Payments')}
        subtitle={t(
          'Every payment on the platform. Search by payment id, processor reference, customer e-mail, merchant e-mail or account id.',
        )}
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
          <SearchField label={t('Search payments')} placeholder={t('Search by id, customer or merchant')} onChange={setQ} />
          <Select
            label={t('Status')}
            hideLabel
            value={status}
            onChange={(e) => setStatus(e.target.value as PaymentStatus | '')}
            options={[{ value: '', label: t('All statuses') }, ...PAYMENT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL(s) }))]}
          />
          <Select
            label={t('Currency')}
            hideLabel
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency | '')}
            options={[{ value: '', label: t('All currencies') }, ...CURRENCIES.map((c) => ({ value: c, label: c }))]}
          />
          <Input label={t('From')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          <Input
            label={t('To')}
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            min={from || undefined}
            error={rangeError}
          />
        </div>
        {showPix && (pixRows.length > 0 || pixQuery.isError) && (
          <section className="stack">
            <h2 className="adm-h2">{t('Pix codes not paid yet')}</h2>
            <p className="muted small">{t('Generated, but no money received: they are not payments and are counted nowhere.')}</p>
            <PagedTable
              query={pixQuery}
              caption={t('Pix codes not paid yet')}
              noun={t('Pix codes')}
              columns={pixColumns}
              rowKey={(c) => `${c.mode}:${c.id}`}
              empty={null}
            />
          </section>
        )}
        <PagedTable
          query={query}
          caption={mode === 'live' ? t('Live payments') : t('Test payments')}
          noun={t('payments')}
          columns={columns}
          rowKey={(p) => `${p.mode}:${p.id}`}
          empty={<NothingFound what={t('payments')} filtered={filtered} />}
        />
      </div>
    </>
  );
}
