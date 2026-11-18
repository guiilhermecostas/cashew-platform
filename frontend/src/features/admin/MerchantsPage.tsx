import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KYC_STATUSES, type AdminMerchantDto, type AdminPendingFilter, type KycStatus } from '@cashew/shared';
import { Badge, PageHeader, Select, type Column } from '../../components/ui';
import { formatDate, humanize } from '../../lib/format';
import { t } from '../../i18n';
import { countryName } from '../../lib/countries';
import { useMerchants } from './api';
import { KycBadge, NothingFound, PagedTable, PendingBadges, Person, SearchField } from './components';
import { KYC_LABEL } from './labels';
import { useAdminTitle } from './hooks';

export const merchantColumns = (): Array<Column<AdminMerchantDto>> => [
  {
    key: 'merchant',
    header: t('Merchant'),
    cell: (m) => (
      <Link
        to={`/admin/merchants/${encodeURIComponent(m.accountId)}`}
        className="adm-link"
        aria-label={t('Open merchant {name}', { name: m.owner.name })}
      >
        <Person name={m.owner.name} email={m.owner.email} />
      </Link>
    ),
  },
  { key: 'account', header: t('Account'), cell: (m) => <span className="mono small">{m.accountId}</span> },
  {
    key: 'kyc',
    header: t('Verification'),
    cell: (m) => (
      <span className="row wrap">
        <KycBadge status={m.kycStatus} />
        {m.blockedAt && <Badge tone="bad">{t('Blocked')}</Badge>}
      </span>
    ),
  },
  {
    key: 'pending',
    header: t('Pending'),
    cell: (m) => (
      <span className="row wrap">
        <PendingBadges pending={m.pending} />
      </span>
    ),
  },
  {
    key: 'business',
    header: t('Business'),
    cell: (m) => (m.businessType ? `${t(humanize(m.businessType))}${m.country ? ` · ${countryName(m.country)}` : ''}` : '—'),
  },
  { key: 'created', header: t('Signed up'), cell: (m) => <span className="nowrap">{formatDate(m.createdAt)}</span> },
];

export function MerchantsPage() {
  useAdminTitle(t('Merchants'));
  const [q, setQ] = useState('');
  const [kycStatus, setKycStatus] = useState<KycStatus | ''>('');
  const [account, setAccount] = useState<'' | 'blocked' | 'active'>('');
  const [pending, setPending] = useState<AdminPendingFilter | ''>('');
  const query = useMerchants({
    limit: 25,
    ...(q ? { q } : {}),
    ...(kycStatus ? { kycStatus } : {}),
    ...(account ? { blocked: account === 'blocked' } : {}),
    ...(pending ? { pending } : {}),
  });
  const filtered = !!q || !!kycStatus || !!account || !!pending;

  return (
    <>
      <PageHeader title={t('Merchants')} subtitle={t('Everyone who has an account. Search by name, e-mail address or account id.')} />
      <div className="stack">
        <div className="adm-filters">
          <SearchField label={t('Search merchants')} placeholder={t('Search by name, e-mail or account id')} onChange={setQ} />
          <Select
            label={t('Verification status')}
            hideLabel
            value={kycStatus}
            onChange={(e) => setKycStatus(e.target.value as KycStatus | '')}
            options={[{ value: '', label: t('All statuses') }, ...KYC_STATUSES.map((s) => ({ value: s, label: t(KYC_LABEL[s]) }))]}
          />
          <Select
            label={t('Account status')}
            hideLabel
            value={account}
            onChange={(e) => setAccount(e.target.value as '' | 'blocked' | 'active')}
            options={[
              { value: '', label: t('Active and blocked') },
              { value: 'active', label: t('Active only') },
              { value: 'blocked', label: t('Blocked only') },
            ]}
          />
          <Select
            label={t('Pending')}
            hideLabel
            value={pending}
            onChange={(e) => setPending(e.target.value as AdminPendingFilter | '')}
            options={[
              { value: '', label: t('All merchants') },
              { value: 'face', label: t('Pending face verification') },
              { value: 'mfa', label: t('Pending 2FA') },
              { value: 'any', label: t('Pending face or 2FA') },
            ]}
          />
        </div>
        <PagedTable
          query={query}
          caption={t('Merchants')}
          noun={t('merchants')}
          columns={merchantColumns()}
          rowKey={(m) => m.accountId}
          empty={<NothingFound what={t('merchants')} filtered={filtered} />}
        />
      </div>
    </>
  );
}
