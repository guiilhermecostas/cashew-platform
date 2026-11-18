import { useState } from 'react';
import type { AdminAuditEventDto } from '@cashew/shared';
import { Input, PageHeader, Select, type Column } from '../../components/ui';
import { msg, t } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { useAudit } from './api';
import { NothingFound, PagedTable } from './components';
import { useAdminTitle } from './hooks';

const FAMILIES = [
  { value: '', label: msg('All events') },
  { value: 'admin.', label: msg('Staff actions') },
  { value: 'login.', label: msg('Sign-ins') },
  { value: 'kyc.', label: msg('Verification') },
  { value: 'payout_account.', label: msg('Payout wallets') },
  { value: 'payout.', label: msg('Withdrawals') },
];

const columns = (): Array<Column<AdminAuditEventDto>> => [
  { key: 'ts', header: t('When'), cell: (e) => <span className="nowrap">{formatDateTime(e.ts)}</span> },
  { key: 'type', header: t('Event'), cell: (e) => <span className="mono">{e.type}</span> },
  { key: 'account', header: t('Merchant account'), cell: (e) => <span className="mono small">{e.accountId ?? '—'}</span> },
  { key: 'ip', header: t('IP address'), cell: (e) => e.ip ?? '—' },
  {
    key: 'meta',
    header: t('Details'),
    cell: (e) =>
      e.meta && Object.keys(e.meta).length > 0 ? (
        <details className="adm-meta">
          <summary>{t('View')}</summary>
          <pre>{JSON.stringify(e.meta, null, 2)}</pre>
        </details>
      ) : (
        '—'
      ),
  },
];

export function AuditPage() {
  useAdminTitle(t('Audit log'));
  const [family, setFamily] = useState('');
  const [account, setAccount] = useState('');
  const accountId = account.trim();
  const query = useAudit({ limit: 50, ...(family ? { type: family } : {}), ...(accountId ? { accountId } : {}) });

  return (
    <>
      <PageHeader
        title={t('Audit log')}
        subtitle={t('The tamper-evident trail of security and staff events, newest first. It never holds secrets.')}
      />
      <div className="stack">
        <div className="adm-filters">
          <Select
            label={t('Event type')}
            hideLabel
            value={family}
            onChange={(e) => setFamily(e.target.value)}
            options={FAMILIES.map((f) => ({ ...f, label: t(f.label) }))}
          />
          <Input
            label={t('Merchant account id')}
            hideLabel
            placeholder={t('Filter by account id (acct_…)')}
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
          caption={t('Audit log')}
          noun={t('events')}
          columns={columns()}
          rowKey={(e) => String(e.id)}
          empty={<NothingFound what={t('events')} filtered={!!family || !!accountId} />}
        />
      </div>
    </>
  );
}
