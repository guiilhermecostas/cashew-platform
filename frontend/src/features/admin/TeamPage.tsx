import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isFullAccess, isSubset, type AdminStaffMemberDto, type StaffInviteDto, type StaffInviteStatus } from '@cashew/shared';
import { Badge, Button, DataTable, EmptyState, PageHeader, Tabs, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDate, formatDateTime } from '../../lib/format';
import { msg, t } from '../../i18n';
import { ADMIN_KEY, setStaffDisabled, useStaffList } from './api';
import { StaffActionDialog } from './components';
import { EditAccessDialog } from './EditAccessDialog';
import { InviteDialog } from './InviteDialog';
import { ResetSignInDialog } from './ResetSignInDialog';
import { ROLE_LABEL } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';
import { permissionLabel } from './staffSharedTexts';
import { INVITES_KEY, cancelSignInReset, resendInvite, resendSignInReset, revokeInvite, useInvites } from './teamApi';
import './team.css';

const SHOWN_CHIPS = 3;
const STATUS: Record<StaffInviteStatus, { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' }> = {
  pending: { label: msg('Pending'), tone: 'warn' },
  accepted: { label: msg('Accepted'), tone: 'good' },
  expired: { label: msg('Expired'), tone: 'neutral' },
  revoked: { label: msg('Revoked'), tone: 'bad' },
};

/** What someone may do: "Full access", or the first few permissions and a count (the full list is in Edit access). */
function AccessChips({ permissions }: { permissions: AdminStaffMemberDto['permissions'] }) {
  if (isFullAccess(permissions)) return <Badge tone="brand">{t('Full access')}</Badge>;
  const shown = permissions.slice(0, SHOWN_CHIPS);
  const rest = permissions.length - shown.length;
  return (
    <div className="team-chips" title={permissions.map((p) => permissionLabel(p)).join(', ')}>
      {shown.map((p) => (
        <Badge key={p}>{permissionLabel(p)}</Badge>
      ))}
      {rest > 0 && <Badge>{t('+{n} more', { n: rest })}</Badge>}
    </div>
  );
}

type Tab = 'members' | 'invitations';

export function TeamPage() {
  useAdminTitle(t('Team'));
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
  const [resetting, setResetting] = useState<AdminStaffMemberDto | null>(null);
  const [resendLink, setResendLink] = useState<AdminStaffMemberDto | null>(null);
  const [cancelling, setCancelling] = useState<AdminStaffMemberDto | null>(null);
  const disabling = !!toggle && !toggle.disabledAt;
  /** A member can only manage access that is within their own (the server enforces it as well). */
  const within = (perms: readonly AdminStaffMemberDto['permissions'][number][]) => isSubset(perms, mine);

  const memberColumns: Array<Column<AdminStaffMemberDto>> = [
    {
      key: 'member',
      header: t('Member'),
      cell: (s) => (
        <div className="adm-cell">
          <span className="trunc">
            {s.name}
            {s.id === me?.id && <span className="muted"> {t('(you)')}</span>}
          </span>
          <span className="muted small trunc">{s.email}</span>
        </div>
      ),
    },
    { key: 'access', header: t('Access'), cell: (s) => <AccessChips permissions={s.permissions} /> },
    {
      key: 'status',
      header: t('Status'),
      cell: (s) =>
        s.disabledAt ? (
          <Badge tone="bad">{t('Disabled')}</Badge>
        ) : s.signInReset ? (
          <Badge tone="warn">{s.signInReset.status === 'expired' ? t('Reset link expired') : t('Sign-in reset pending')}</Badge>
        ) : (
          <Badge tone="good">{t('Active')}</Badge>
        ),
    },
    {
      key: 'last',
      header: t('Last sign-in'),
      cell: (s) => (s.lastLoginAt ? <span className="nowrap">{formatDateTime(s.lastLoginAt)}</span> : t('Never')),
    },
    { key: 'added', header: t('Added'), cell: (s) => <span className="nowrap">{formatDate(s.createdAt)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('Actions')}</span>,
      align: 'right',
      cell: (s) =>
        s.id === me?.id ? null : !within(s.permissions) ? (
          <span className="muted small">{t('Higher access')}</span>
        ) : (
          <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
            <Button size="sm" onClick={() => setEditing(s)} aria-label={t('Edit access of {name}', { name: s.name })}>
              {t('Edit access')}
            </Button>
            {s.signInReset ? (
              <>
                <Button size="sm" onClick={() => setResendLink(s)} aria-label={t('Send the reset link again to {name}', { name: s.name })}>
                  {t('Send link again')}
                </Button>
                <Button size="sm" onClick={() => setCancelling(s)} aria-label={t('Cancel the sign-in reset of {name}', { name: s.name })}>
                  {t('Cancel reset')}
                </Button>
              </>
            ) : (
              !s.disabledAt && (
                <Button size="sm" onClick={() => setResetting(s)} aria-label={t('Reset the sign-in of {name}', { name: s.name })}>
                  {t('Reset sign-in')}
                </Button>
              )
            )}
            <Button
              size="sm"
              variant={s.disabledAt ? 'secondary' : 'danger'}
              onClick={() => setToggle(s)}
              aria-label={s.disabledAt ? t('Enable {name}', { name: s.name }) : t('Disable {name}', { name: s.name })}
            >
              {s.disabledAt ? t('Enable') : t('Disable')}
            </Button>
          </div>
        ),
    },
  ];

  const inviteColumns: Array<Column<StaffInviteDto>> = [
    { key: 'email', header: t('E-mail'), cell: (i) => <span className="trunc">{i.email}</span> },
    { key: 'access', header: t('Access'), cell: (i) => <AccessChips permissions={i.permissions} /> },
    {
      key: 'status',
      header: t('Status'),
      cell: (i) => <Badge tone={STATUS[i.status].tone}>{t(STATUS[i.status].label)}</Badge>,
    },
    { key: 'by', header: t('Invited by'), cell: (i) => <span className="trunc">{i.invitedBy}</span> },
    { key: 'sent', header: t('Last sent'), cell: (i) => <span className="nowrap">{formatDateTime(i.lastSentAt)}</span> },
    {
      key: 'expires',
      header: t('Expires'),
      cell: (i) => (i.status === 'accepted' ? '—' : <span className="nowrap">{formatDateTime(i.expiresAt)}</span>),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('Actions')}</span>,
      align: 'right',
      cell: (i) =>
        (i.status === 'pending' || i.status === 'expired') && within(i.permissions) ? (
          <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
            <Button size="sm" onClick={() => setResend(i)} aria-label={t('Resend the invitation to {email}', { email: i.email })}>
              {t('Resend')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setRevoke(i)}
              aria-label={t('Revoke the invitation to {email}', { email: i.email })}
            >
              {t('Revoke')}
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
      title={t('We could not load the team')}
    />
  ) : (
    <DataTable
      caption={t('Staff members')}
      columns={memberColumns}
      rows={members.data?.data}
      loading={members.isPending}
      rowKey={(s) => s.id}
      empty={<EmptyState icon={null} title={t('No staff members')} />}
    />
  );
  const invitationsPanel = invites.isError ? (
    <ErrorState
      error={invites.error}
      onRetry={() => void invites.refetch()}
      retrying={invites.isFetching}
      title={t('We could not load the invitations')}
    />
  ) : (
    <DataTable
      caption={t('Invitations')}
      columns={inviteColumns}
      rows={invites.data?.data}
      loading={invites.isPending}
      rowKey={(i) => i.id}
      empty={
        <EmptyState
          icon={null}
          title={t('No invitations yet')}
          description={t('Invite a colleague and choose exactly what they can do.')}
          action={
            <Button variant="primary" onClick={() => setInviting(true)}>
              {t('Invite a member')}
            </Button>
          }
        />
      }
    />
  );

  return (
    <>
      <PageHeader
        title={t('Team')}
        subtitle={t('Who can sign in to the staff console, and exactly what each person can do.')}
        actions={
          <Button variant="primary" onClick={() => setInviting(true)}>
            {t('Invite a member')}
          </Button>
        }
      />
      <Tabs
        label={t('Team')}
        value={tab}
        onChange={(id) => setTab(id as Tab)}
        items={[
          { id: 'members', label: t('Members'), content: membersPanel },
          {
            id: 'invitations',
            label: pendingCount ? t('Invitations ({n})', { n: pendingCount }) : t('Invitations'),
            content: invitationsPanel,
          },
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
      <ResetSignInDialog member={resetting} open={!!resetting} onClose={() => setResetting(null)} />
      <StaffActionDialog
        open={!!resendLink}
        onClose={() => setResendLink(null)}
        title={t('Send the reset link again?')}
        description={
          resendLink
            ? t('{name} gets a new link and a fresh 24 hours. The earlier link stops working. They stay signed out until they use it.', {
                name: resendLink.name,
              })
            : ''
        }
        confirmLabel={t('Send link again')}
        successTitle={t('Reset link sent again')}
        run={async () => {
          const r = await resendSignInReset(resendLink!.id);
          await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
          if (!r.emailSent) throw new Error(t('The e-mail could not be sent. Try again in a moment.'));
        }}
      />
      <StaffActionDialog
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title={t('Cancel this reset?')}
        description={
          cancelling
            ? t('The link sent to {name} stops working, and their old password and authenticator work again.', { name: cancelling.name })
            : ''
        }
        confirmLabel={t('Cancel reset')}
        danger
        successTitle={t('Reset cancelled')}
        run={async () => {
          await cancelSignInReset(cancelling!.id);
          await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
        }}
      />

      <StaffActionDialog
        open={!!toggle}
        onClose={() => setToggle(null)}
        title={disabling ? t('Disable this member?') : t('Enable this member?')}
        description={
          toggle
            ? disabling
              ? t('{name} is signed out everywhere at once and cannot sign in again until the account is enabled.', { name: toggle.name })
              : t('{name} will be able to sign in again with their password and authenticator. Their access is {role}.', {
                  name: toggle.name,
                  role: t(ROLE_LABEL[toggle.role]).toLowerCase(),
                })
            : ''
        }
        confirmLabel={disabling ? t('Disable member') : t('Enable member')}
        danger={disabling}
        successTitle={disabling ? t('Member disabled') : t('Member enabled')}
        run={async () => {
          await setStaffDisabled(toggle!.id, disabling);
          await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
        }}
      />
      <StaffActionDialog
        open={!!resend}
        onClose={() => setResend(null)}
        title={t('Resend this invitation?')}
        description={
          resend ? t('{email} gets a new link and a fresh 72 hours. The earlier link stops working.', { email: resend.email }) : ''
        }
        confirmLabel={t('Resend invitation')}
        successTitle={t('Invitation sent again')}
        run={async () => {
          await resendInvite(resend!.id);
          await refreshInvites();
        }}
      />
      <StaffActionDialog
        open={!!revoke}
        onClose={() => setRevoke(null)}
        title={t('Revoke this invitation?')}
        description={
          revoke ? t('The link sent to {email} stops working at once. You can invite them again later.', { email: revoke.email }) : ''
        }
        confirmLabel={t('Revoke invitation')}
        danger
        successTitle={t('Invitation revoked')}
        run={async () => {
          await revokeInvite(revoke!.id);
          await refreshInvites();
        }}
      />
    </>
  );
}
