import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminStaffMemberDto } from '@cashew/shared';
import { Badge, Button, DataTable, EmptyState, PageHeader, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDate, formatDateTime } from '../../lib/format';
import { ADMIN_KEY, setStaffDisabled, useStaffList } from './api';
import { StaffActionDialog } from './components';
import { ROLE_LABEL } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

export function TeamPage() {
  useAdminTitle('Team');
  const { staff: me } = useStaff();
  const qc = useQueryClient();
  const q = useStaffList();
  const [target, setTarget] = useState<AdminStaffMemberDto | null>(null);
  const disabling = !!target && !target.disabledAt;

  const columns: Array<Column<AdminStaffMemberDto>> = [
    {
      key: 'member',
      header: 'Member',
      cell: (s) => (
        <div className="adm-cell">
          <span className="trunc">
            {s.name}
            {s.id === me?.id && <span className="muted"> (you)</span>}
          </span>
          <span className="muted small trunc">{s.email}</span>
        </div>
      ),
    },
    { key: 'role', header: 'Role', cell: (s) => ROLE_LABEL[s.role] },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => (s.disabledAt ? <Badge tone="bad">Disabled</Badge> : <Badge tone="good">Active</Badge>),
    },
    {
      key: 'last',
      header: 'Last sign-in',
      cell: (s) => (s.lastLoginAt ? <span className="nowrap">{formatDateTime(s.lastLoginAt)}</span> : 'Never'),
    },
    { key: 'added', header: 'Added', cell: (s) => <span className="nowrap">{formatDate(s.createdAt)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (s) =>
        s.id === me?.id ? null : (
          <Button
            size="sm"
            variant={s.disabledAt ? 'secondary' : 'danger'}
            onClick={() => setTarget(s)}
            aria-label={`${s.disabledAt ? 'Enable' : 'Disable'} ${s.name}`}
          >
            {s.disabledAt ? 'Enable' : 'Disable'}
          </Button>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Team"
        subtitle="Staff accounts. New members are created by an administrator on the server, never from the browser."
      />
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load the team" />
      ) : (
        <DataTable
          caption="Staff members"
          columns={columns}
          rows={q.data?.data}
          loading={q.isPending}
          rowKey={(s) => s.id}
          empty={<EmptyState icon={null} title="No staff members" />}
        />
      )}
      <StaffActionDialog
        open={!!target}
        onClose={() => setTarget(null)}
        title={disabling ? 'Disable this member?' : 'Enable this member?'}
        description={
          target
            ? disabling
              ? `${target.name} is signed out everywhere at once and cannot sign in again until an administrator enables the account.`
              : `${target.name} will be able to sign in again with their password and authenticator.`
            : ''
        }
        confirmLabel={disabling ? 'Disable member' : 'Enable member'}
        danger={disabling}
        successTitle={disabling ? 'Member disabled' : 'Member enabled'}
        run={async () => {
          await setStaffDisabled(target!.id, disabling);
          await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
        }}
      />
    </>
  );
}
