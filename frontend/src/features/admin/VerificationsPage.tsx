import { useState } from 'react';
import { Link } from 'react-router-dom';
import { COUNTRIES, type AdminVerificationItemDto, type KycStatus } from '@cashew/shared';
import { EmptyState, PageHeader, Tabs, type Column } from '../../components/ui';
import { formatDate, humanize } from '../../lib/format';
import { useVerifications } from './api';
import { KycBadge, NothingFound, PagedTable, Person, SearchField } from './components';
import { useAdminTitle } from './hooks';

const TABS: Array<{ id: KycStatus; label: string }> = [
  { id: 'pending_review', label: 'Pending review' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'in_progress', label: 'In progress' },
];

export function VerificationsPage() {
  useAdminTitle('Verifications');
  const [status, setStatus] = useState<KycStatus>('pending_review');
  const [q, setQ] = useState('');
  const query = useVerifications({ status, limit: 25, ...(q ? { q } : {}) });
  const queue = status === 'pending_review';

  const columns: Array<Column<AdminVerificationItemDto>> = [
    {
      key: 'merchant',
      header: 'Merchant',
      cell: (v) => (
        <Link
          to={`/admin/verifications/${encodeURIComponent(v.accountId)}`}
          className="adm-link"
          aria-label={`Open verification of ${v.owner.name}`}
        >
          <Person name={v.owner.name} email={v.owner.email} />
        </Link>
      ),
    },
    { key: 'status', header: 'Status', cell: (v) => <KycBadge status={v.status} /> },
    {
      key: 'business',
      header: 'Business',
      cell: (v) =>
        v.businessType
          ? `${humanize(v.businessType)}${v.country ? ` · ${(COUNTRIES as Record<string, string>)[v.country] ?? v.country}` : ''}`
          : '—',
    },
    {
      key: 'submitted',
      header: queue ? 'Waiting since' : 'Submitted',
      cell: (v) => (v.submittedAt ? <span className="nowrap">{formatDate(v.submittedAt)}</span> : '—'),
    },
    { key: 'reviewed', header: 'Reviewed', cell: (v) => (v.reviewedAt ? <span className="nowrap">{formatDate(v.reviewedAt)}</span> : '—') },
  ];

  return (
    <>
      <PageHeader title="Verifications" subtitle="Identity reviews. The queue lists the oldest application first." />
      <div className="stack">
        <Tabs
          label="Verification status"
          value={status}
          onChange={(id) => setStatus(id as KycStatus)}
          items={TABS.map((t) => ({ id: t.id, label: t.label }))}
        />
        <div className="adm-filters">
          <SearchField label="Search verifications" placeholder="Search by name, e-mail or account id" onChange={setQ} />
        </div>
        <PagedTable
          query={query}
          caption={`Verifications: ${TABS.find((t) => t.id === status)?.label.toLowerCase()}`}
          noun="applications"
          columns={columns}
          rowKey={(v) => v.accountId}
          empty={
            q ? (
              <NothingFound what="applications" filtered />
            ) : (
              <EmptyState
                icon={null}
                title={queue ? 'The queue is empty' : 'Nothing here'}
                description={queue ? 'No application is waiting for review.' : 'No application has this status.'}
              />
            )
          }
        />
      </div>
    </>
  );
}
