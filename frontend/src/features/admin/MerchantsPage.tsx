import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KYC_STATUSES, type AdminMerchantDto, type KycStatus } from '@cashew/shared';
import { Badge, PageHeader, Select, type Column } from '../../components/ui';
import { formatDate, humanize } from '../../lib/format';
import { t } from '../../i18n';
import { countryName } from '../../lib/countries';
import { useMerchants } from './api';
import { KycBadge, NothingFound, PagedTable, Person, SearchField } from './components';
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
  const query = useMerchants({
    limit: 25,
    ...(q ? { q } : {}),
    ...(kycStatus ? { kycStatus } : {}),
    ...(account ? { blocked: account === 'blocked' } : {}),
  });
  const filtered = !!q || !!kycStatus || !!account;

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
