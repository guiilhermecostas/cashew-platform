import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KYC_STATUSES, COUNTRIES, type AdminMerchantDto, type KycStatus } from '@cashew/shared';
import { Badge, PageHeader, Select, type Column } from '../../components/ui';
import { formatDate, humanize } from '../../lib/format';
import { useMerchants } from './api';
import { KycBadge, NothingFound, PagedTable, Person, SearchField } from './components';
import { KYC_LABEL } from './labels';
import { useAdminTitle } from './hooks';

const countryName = (c: string | null) => (c ? ((COUNTRIES as Record<string, string>)[c] ?? c) : null);

export const merchantColumns: Array<Column<AdminMerchantDto>> = [
  {
    key: 'merchant',
    header: 'Merchant',
    cell: (m) => (
      <Link to={`/admin/merchants/${encodeURIComponent(m.accountId)}`} className="adm-link" aria-label={`Open merchant ${m.owner.name}`}>
        <Person name={m.owner.name} email={m.owner.email} />
      </Link>
    ),
  },
  { key: 'account', header: 'Account', cell: (m) => <span className="mono small">{m.accountId}</span> },
  {
    key: 'kyc',
    header: 'Verification',
    cell: (m) => (
      <span className="row wrap">
        <KycBadge status={m.kycStatus} />
        {m.blockedAt && <Badge tone="bad">Blocked</Badge>}
      </span>
    ),
  },
  {
    key: 'business',
    header: 'Business',
    cell: (m) => (m.businessType ? `${humanize(m.businessType)}${m.country ? ` · ${countryName(m.country)}` : ''}` : '—'),
  },
  { key: 'created', header: 'Signed up', cell: (m) => <span className="nowrap">{formatDate(m.createdAt)}</span> },
];

export function MerchantsPage() {
  useAdminTitle('Merchants');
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
      <PageHeader title="Merchants" subtitle="Everyone who has an account. Search by name, e-mail address or account id." />
      <div className="stack">
        <div className="adm-filters">
          <SearchField label="Search merchants" placeholder="Search by name, e-mail or account id" onChange={setQ} />
          <Select
            label="Verification status"
            hideLabel
            value={kycStatus}
            onChange={(e) => setKycStatus(e.target.value as KycStatus | '')}
            options={[{ value: '', label: 'All statuses' }, ...KYC_STATUSES.map((s) => ({ value: s, label: KYC_LABEL[s] }))]}
          />
          <Select
            label="Account status"
            hideLabel
            value={account}
            onChange={(e) => setAccount(e.target.value as '' | 'blocked' | 'active')}
            options={[
              { value: '', label: 'Active and blocked' },
              { value: 'active', label: 'Active only' },
              { value: 'blocked', label: 'Blocked only' },
            ]}
          />
        </div>
        <PagedTable
          query={query}
          caption="Merchants"
          noun="merchants"
          columns={merchantColumns}
          rowKey={(m) => m.accountId}
          empty={<NothingFound what="merchants" filtered={filtered} />}
        />
      </div>
    </>
  );
}
