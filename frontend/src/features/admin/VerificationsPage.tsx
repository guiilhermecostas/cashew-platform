import { useState } from 'react';
import { Link } from 'react-router-dom';
import { type AdminVerificationItemDto, type KycStatus } from '@cashew/shared';
import { EmptyState, PageHeader, Tabs, type Column } from '../../components/ui';
import { formatDate, humanize } from '../../lib/format';
import { countryName } from '../../lib/countries';
import { msg, t } from '../../i18n';
import { useVerifications } from './api';
import { KycBadge, NothingFound, PagedTable, Person, SearchField } from './components';
import { useAdminTitle } from './hooks';

const TABS: Array<{ id: KycStatus; label: string }> = [
  { id: 'pending_review', label: msg('Pending review') },
  { id: 'approved', label: msg('Approved') },
  { id: 'rejected', label: msg('Rejected') },
  { id: 'in_progress', label: msg('In progress') },
];

export function VerificationsPage() {
  useAdminTitle(t('Verifications'));
  const [status, setStatus] = useState<KycStatus>('pending_review');
  const [q, setQ] = useState('');
  const query = useVerifications({ status, limit: 25, ...(q ? { q } : {}) });
  const queue = status === 'pending_review';

  const columns: Array<Column<AdminVerificationItemDto>> = [
    {
      key: 'merchant',
      header: t('Merchant'),
      cell: (v) => (
        <Link
          to={`/admin/verifications/${encodeURIComponent(v.accountId)}`}
          className="adm-link"
          aria-label={t('Open verification of {name}', { name: v.owner.name })}
        >
          <Person name={v.owner.name} email={v.owner.email} />
        </Link>
      ),
    },
    { key: 'status', header: t('Status'), cell: (v) => <KycBadge status={v.status} /> },
    {
      key: 'business',
      header: t('Business'),
      cell: (v) => (v.businessType ? `${t(humanize(v.businessType))}${v.country ? ` · ${countryName(v.country)}` : ''}` : '—'),
    },
    {
      key: 'submitted',
      header: queue ? t('Waiting since') : t('Submitted'),
      cell: (v) => (v.submittedAt ? <span className="nowrap">{formatDate(v.submittedAt)}</span> : '—'),
    },
    {
      key: 'reviewed',
      header: t('Reviewed'),
      cell: (v) => (v.reviewedAt ? <span className="nowrap">{formatDate(v.reviewedAt)}</span> : '—'),
    },
  ];

  return (
    <>
      <PageHeader title={t('Verifications')} subtitle={t('Identity reviews. The queue lists the oldest application first.')} />
      <div className="stack">
        <Tabs
          label={t('Verification status')}
          value={status}
          onChange={(id) => setStatus(id as KycStatus)}
          items={TABS.map((tab) => ({ id: tab.id, label: t(tab.label) }))}
        />
        <div className="adm-filters">
          <SearchField label={t('Search verifications')} placeholder={t('Search by name, e-mail or account id')} onChange={setQ} />
        </div>
        <PagedTable
          query={query}
          caption={t('Verifications: {status}', { status: t(TABS.find((tab) => tab.id === status)!.label).toLowerCase() })}
          noun={t('applications')}
          columns={columns}
          rowKey={(v) => v.accountId}
          empty={
            q ? (
              <NothingFound what={t('applications')} filtered />
            ) : (
              <EmptyState
                icon={null}
                title={queue ? t('The queue is empty') : t('Nothing here')}
                description={queue ? t('No application is waiting for review.') : t('No application has this status.')}
              />
            )
          }
        />
      </div>
    </>
  );
}
