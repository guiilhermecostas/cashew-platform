import { useState } from 'react';
import type { AdminAuditEventDto } from '@cashew/shared';
import { Input, PageHeader, Select, type Column } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { useAudit } from './api';
import { NothingFound, PagedTable } from './components';
import { useAdminTitle } from './hooks';

const FAMILIES = [
  { value: '', label: 'All events' },
  { value: 'admin.', label: 'Staff actions' },
  { value: 'login.', label: 'Sign-ins' },
  { value: 'kyc.', label: 'Verification' },
  { value: 'payout_account.', label: 'Payout wallets' },
  { value: 'payout.', label: 'Withdrawals' },
];

const columns: Array<Column<AdminAuditEventDto>> = [
  { key: 'ts', header: 'When', cell: (e) => <span className="nowrap">{formatDateTime(e.ts)}</span> },
  { key: 'type', header: 'Event', cell: (e) => <span className="mono">{e.type}</span> },
  { key: 'account', header: 'Merchant account', cell: (e) => <span className="mono small">{e.accountId ?? '—'}</span> },
  { key: 'ip', header: 'IP address', cell: (e) => e.ip ?? '—' },
  {
    key: 'meta',
    header: 'Details',
    cell: (e) =>
      e.meta && Object.keys(e.meta).length > 0 ? (
        <details className="adm-meta">
          <summary>View</summary>
          <pre>{JSON.stringify(e.meta, null, 2)}</pre>
        </details>
      ) : (
        '—'
      ),
  },
];

export function AuditPage() {
  useAdminTitle('Audit log');
  const [family, setFamily] = useState('');
  const [account, setAccount] = useState('');
  const accountId = account.trim();
  const query = useAudit({ limit: 50, ...(family ? { type: family } : {}), ...(accountId ? { accountId } : {}) });

  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="The tamper-evident trail of security and staff events, newest first. It never holds secrets."
      />
      <div className="stack">
        <div className="adm-filters">
          <Select label="Event type" hideLabel value={family} onChange={(e) => setFamily(e.target.value)} options={FAMILIES} />
          <Input
            label="Merchant account id"
            hideLabel
            placeholder="Filter by account id (acct_…)"
            className="adm-search"
            autoComplete="off"
            spellCheck={false}
            maxLength={60}
            value={account}
            onChange={(e) => setAccount(e.target.value)}
          />
        </div>
        <PagedTable
          query={query}
          caption="Audit log"
          noun="events"
          columns={columns}
          rowKey={(e) => String(e.id)}
          empty={<NothingFound what="events" filtered={!!family || !!accountId} />}
        />
      </div>
    </>
  );
}
