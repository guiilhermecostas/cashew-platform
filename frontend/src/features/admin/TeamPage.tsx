import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  PERMISSION_META,
  isFullAccess,
  isSubset,
  type AdminStaffMemberDto,
  type StaffInviteDto,
  type StaffInviteStatus,
} from '@cashew/shared';
import { Badge, Button, DataTable, EmptyState, PageHeader, Tabs, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDate, formatDateTime } from '../../lib/format';
import { ADMIN_KEY, setStaffDisabled, useStaffList } from './api';
import { StaffActionDialog } from './components';
import { EditAccessDialog } from './EditAccessDialog';
import { InviteDialog } from './InviteDialog';
import { ROLE_LABEL } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';
import { INVITES_KEY, resendInvite, revokeInvite, useInvites } from './teamApi';
import './team.css';

const SHOWN_CHIPS = 3;
const STATUS: Record<StaffInviteStatus, { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' }> = {
  pending: { label: 'Pending', tone: 'warn' },
  accepted: { label: 'Accepted', tone: 'good' },
  expired: { label: 'Expired', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'bad' },
};

/** What someone may do: "Full access", or the first few permissions and a count (the full list is in Edit access). */
function AccessChips({ permissions }: { permissions: AdminStaffMemberDto['permissions'] }) {
  if (isFullAccess(permissions)) return <Badge tone="brand">Full access</Badge>;
  const shown = permissions.slice(0, SHOWN_CHIPS);
  const rest = permissions.length - shown.length;
  return (
    <div className="team-chips" title={permissions.map((p) => PERMISSION_META[p].label).join(', ')}>
      {shown.map((p) => (
        <Badge key={p}>{PERMISSION_META[p].label}</Badge>
      ))}
      {rest > 0 && <Badge>+{rest} more</Badge>}
    </div>
  );
}

type Tab = 'members' | 'invitations';

export function TeamPage() {
  useAdminTitle('Team');
  const { staff: me, session } = useStaff();
  const mine = session?.permissions ?? [];
  const qc = useQueryClient();
  const members = useStaffList();
  const [tab, setTab] = useState<Tab>('members');
  const invites = useInvites();
  const [toggle, setToggle] = useState<AdminStaffMemberDto | null>(null);
  const [editing, setEditing] = useState<AdminStaffMemberDto | null>(null);
  const [inviting, setInviting] = useState(false);
  const [resend, setResend] = useState<StaffInviteDto | null>(null);
  const [revoke, setRevoke] = useState<StaffInviteDto | null>(null);
  const disabling = !!toggle && !toggle.disabledAt;
  /** A member can only manage access that is within their own (the server enforces it as well). */
  const within = (perms: readonly AdminStaffMemberDto['permissions'][number][]) => isSubset(perms, mine);

  const memberColumns: Array<Column<AdminStaffMemberDto>> = [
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
    { key: 'access', header: 'Access', cell: (s) => <AccessChips permissions={s.permissions} /> },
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
        s.id === me?.id ? null : !within(s.permissions) ? (
          <span className="muted small">Higher access</span>
        ) : (
          <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
            <Button size="sm" onClick={() => setEditing(s)} aria-label={`Edit access of ${s.name}`}>
              Edit access
            </Button>
            <Button
              size="sm"
              variant={s.disabledAt ? 'secondary' : 'danger'}
              onClick={() => setToggle(s)}
              aria-label={`${s.disabledAt ? 'Enable' : 'Disable'} ${s.name}`}
            >
              {s.disabledAt ? 'Enable' : 'Disable'}
            </Button>
          </div>
        ),
    },
  ];

  const inviteColumns: Array<Column<StaffInviteDto>> = [
    { key: 'email', header: 'E-mail', cell: (i) => <span className="trunc">{i.email}</span> },
    { key: 'access', header: 'Access', cell: (i) => <AccessChips permissions={i.permissions} /> },
    {
      key: 'status',
      header: 'Status',
      cell: (i) => <Badge tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Badge>,
    },
    { key: 'by', header: 'Invited by', cell: (i) => <span className="trunc">{i.invitedBy}</span> },
    { key: 'sent', header: 'Last sent', cell: (i) => <span className="nowrap">{formatDateTime(i.lastSentAt)}</span> },
    {
      key: 'expires',
      header: 'Expires',
      cell: (i) => (i.status === 'accepted' ? '—' : <span className="nowrap">{formatDateTime(i.expiresAt)}</span>),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (i) =>
        (i.status === 'pending' || i.status === 'expired') && within(i.permissions) ? (
          <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
            <Button size="sm" onClick={() => setResend(i)} aria-label={`Resend the invitation to ${i.email}`}>
              Resend
            </Button>
            <Button size="sm" variant="danger" onClick={() => setRevoke(i)} aria-label={`Revoke the invitation to ${i.email}`}>
              Revoke
            </Button>
          </div>
        ) : null,
    },
  ];

  const pendingCount = invites.data?.data.filter((i) => i.status === 'pending').length ?? 0;
  const refreshInvites = () => qc.invalidateQueries({ queryKey: INVITES_KEY });

  const membersPanel = members.isError ? (
    <ErrorState
      error={members.error}
      onRetry={() => void members.refetch()}
      retrying={members.isFetching}
      title="We could not load the team"
    />
  ) : (
    <DataTable
      caption="Staff members"
      columns={memberColumns}
      rows={members.data?.data}
      loading={members.isPending}
      rowKey={(s) => s.id}
      empty={<EmptyState icon={null} title="No staff members" />}
    />
  );
  const invitationsPanel = invites.isError ? (
    <ErrorState
      error={invites.error}
      onRetry={() => void invites.refetch()}
      retrying={invites.isFetching}
      title="We could not load the invitations"
    />
  ) : (
    <DataTable
      caption="Invitations"
      columns={inviteColumns}
      rows={invites.data?.data}
      loading={invites.isPending}
      rowKey={(i) => i.id}
      empty={
        <EmptyState
          icon={null}
          title="No invitations yet"
          description="Invite a colleague and choose exactly what they can do."
          action={
            <Button variant="primary" onClick={() => setInviting(true)}>
              Invite a member
            </Button>
          }
        />
      }
    />
  );

  return (
    <>
      <PageHeader
        title="Team"
        subtitle="Who can sign in to the staff console, and exactly what each person can do."
        actions={
          <Button variant="primary" onClick={() => setInviting(true)}>
            Invite a member
          </Button>
        }
      />
      <Tabs
        label="Team"
        value={tab}
        onChange={(id) => setTab(id as Tab)}
        items={[
          { id: 'members', label: 'Members', content: membersPanel },
          { id: 'invitations', label: pendingCount ? `Invitations (${pendingCount})` : 'Invitations', content: invitationsPanel },
        ]}
      />

      <InviteDialog
        open={inviting}
        onClose={() => {
          setInviting(false);
          setTab('invitations');
        }}
        allowed={mine}
      />
      <EditAccessDialog member={editing} open={!!editing} onClose={() => setEditing(null)} allowed={mine} />

      <StaffActionDialog
        open={!!toggle}
        onClose={() => setToggle(null)}
        title={disabling ? 'Disable this member?' : 'Enable this member?'}
        description={
          toggle
            ? disabling
              ? `${toggle.name} is signed out everywhere at once and cannot sign in again until the account is enabled.`
              : `${toggle.name} will be able to sign in again with their password and authenticator. Their access is ${ROLE_LABEL[toggle.role].toLowerCase()}.`
            : ''
        }
        confirmLabel={disabling ? 'Disable member' : 'Enable member'}
        danger={disabling}
        successTitle={disabling ? 'Member disabled' : 'Member enabled'}
        run={async () => {
          await setStaffDisabled(toggle!.id, disabling);
          await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
        }}
      />
      <StaffActionDialog
        open={!!resend}
        onClose={() => setResend(null)}
        title="Resend this invitation?"
        description={resend ? `${resend.email} gets a new link and a fresh 72 hours. The earlier link stops working.` : ''}
        confirmLabel="Resend invitation"
        successTitle="Invitation sent again"
        run={async () => {
          await resendInvite(resend!.id);
          await refreshInvites();
        }}
      />
      <StaffActionDialog
        open={!!revoke}
        onClose={() => setRevoke(null)}
        title="Revoke this invitation?"
        description={revoke ? `The link sent to ${revoke.email} stops working at once. You can invite them again later.` : ''}
        confirmLabel="Revoke invitation"
        danger
        successTitle="Invitation revoked"
        run={async () => {
          await revokeInvite(revoke!.id);
          await refreshInvites();
        }}
      />
    </>
  );
}
