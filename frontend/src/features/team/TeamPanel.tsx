import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  isFullTeamAccess,
  isSubset,
  TEAM_PERMISSION_META,
  type TeamInviteDto,
  type TeamInviteStatus,
  type TeamMemberDto,
} from '@cashew/shared';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  LinkButton,
  useToast,
  type Column,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { useAuthedSession } from '../../lib/session';
import { resendInvite, revokeInvite, teamKey, useTeam } from './api';
import { EditAccessDialog } from './EditAccessDialog';
import { InviteDialog } from './InviteDialog';
import { RemoveMemberDialog } from './RemoveMemberDialog';
import './team.css';

const SHOWN_CHIPS = 3;
const STATUS: Record<TeamInviteStatus, { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' }> = {
  pending: { label: 'Pending', tone: 'warn' },
  accepted: { label: 'Accepted', tone: 'good' },
  expired: { label: 'Expired', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'bad' },
};

/** What someone may do: "Full access", or the first few permissions and a count (the whole list is in Edit access). */
export function AccessChips({ permissions }: { permissions: TeamMemberDto['permissions'] }) {
  if (isFullTeamAccess(permissions)) return <Badge tone="brand">Full access</Badge>;
  const shown = permissions.slice(0, SHOWN_CHIPS);
  const rest = permissions.length - shown.length;
  return (
    <div className="tm-chips" title={permissions.map((p) => TEAM_PERMISSION_META[p].label).join(', ')}>
      {shown.map((p) => (
        <Badge key={p}>{TEAM_PERMISSION_META[p].label}</Badge>
      ))}
      {rest > 0 && <Badge>+{rest} more</Badge>}
    </div>
  );
}

/**
 * Settings > Team: who has access to the account and exactly what each person may do, with the invitations that are waiting. Everything that changes
 * access needs the signed-in person's own authenticator code, so two-step verification must be on first. Visible to people whose role includes managing
 * the team; the server enforces the same rule on every call.
 */
export function TeamPanel() {
  const { user, account } = useAuthedSession();
  const { permissions: mine } = useAccess();
  const { toast } = useToast();
  const qc = useQueryClient();
  const q = useTeam();
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<TeamMemberDto | null>(null);
  const [removing, setRemoving] = useState<TeamMemberDto | null>(null);
  const [resend, setResend] = useState<TeamInviteDto | null>(null);
  const [revoke, setRevoke] = useState<TeamInviteDto | null>(null);
  const [working, setWorking] = useState(false);

  const twoStep = user.mfaEnabled;
  const blocked = account.blocked; // a blocked account cannot change who has access (the server refuses it)
  const locked = !twoStep || blocked;
  /** A person can only manage access that lies within their own (the server enforces it as well). */
  const within = (perms: readonly TeamMemberDto['permissions'][number][]) => isSubset(perms, mine);
  const limits = q.data?.limits;
  const refresh = () => qc.invalidateQueries({ queryKey: teamKey });

  const act = async (what: () => Promise<unknown>, done: string, fail: string, close: () => void) => {
    setWorking(true);
    try {
      await what();
      await refresh();
      toast({ title: done, tone: 'good' });
    } catch (e) {
      toast({ title: fail, ...(isApiError(e) ? { description: e.message } : {}), tone: 'bad' });
    } finally {
      setWorking(false);
      close();
    }
  };

  const memberColumns: Array<Column<TeamMemberDto>> = [
    {
      key: 'person',
      header: 'Person',
      cell: (m) => (
        <div className="tm-person">
          <span className="trunc">
            {m.name}
            {m.you && <span className="muted"> (you)</span>}
          </span>
          <span className="muted small trunc">{m.email}</span>
        </div>
      ),
    },
    { key: 'role', header: 'Role', cell: (m) => <Badge tone={m.role === 'owner' ? 'brand' : 'neutral'}>{m.label}</Badge> },
    {
      key: 'access',
      header: 'Access',
      cell: (m) => (m.role === 'owner' ? <span className="muted small">Everything</span> : <AccessChips permissions={m.permissions} />),
    },
    {
      key: 'twostep',
      header: 'Two-step',
      cell: (m) => <Badge tone={m.mfaEnabled ? 'good' : 'warn'}>{m.mfaEnabled ? 'On' : 'Off'}</Badge>,
    },
    {
      key: 'last',
      header: 'Last sign-in',
      cell: (m) => (m.lastLoginAt ? <span className="nowrap">{formatDateTime(m.lastLoginAt)}</span> : <span className="muted">Never</span>),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (m) =>
        m.you || m.role === 'owner' ? null : !within(m.permissions) ? (
          <span className="muted small">Higher access</span>
        ) : (
          <div className="tm-actions">
            <Button size="sm" disabled={locked} onClick={() => setEditing(m)} aria-label={`Edit access of ${m.name}`}>
              Edit access
            </Button>
            <Button size="sm" variant="danger" disabled={locked} onClick={() => setRemoving(m)} aria-label={`Remove ${m.name}`}>
              Remove
            </Button>
          </div>
        ),
    },
  ];

  const inviteColumns: Array<Column<TeamInviteDto>> = [
    { key: 'email', header: 'E-mail', cell: (i) => <span className="trunc">{i.email}</span> },
    { key: 'access', header: 'Access', cell: (i) => <AccessChips permissions={i.permissions} /> },
    { key: 'status', header: 'Status', cell: (i) => <Badge tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Badge> },
    { key: 'by', header: 'Invited by', cell: (i) => <span className="trunc">{i.invitedBy}</span> },
    { key: 'expires', header: 'Expires', cell: (i) => <span className="nowrap">{formatDateTime(i.expiresAt)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (i) =>
        (i.status === 'pending' || i.status === 'expired') && within(i.permissions) ? (
          <div className="tm-actions">
            <Button size="sm" disabled={blocked} onClick={() => setResend(i)} aria-label={`Resend the invitation to ${i.email}`}>
              Resend
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={blocked}
              onClick={() => setRevoke(i)}
              aria-label={`Revoke the invitation to ${i.email}`}
            >
              Revoke
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="stack stack-4">
      {!twoStep && (
        <Banner
          tone="warn"
          title="Turn on two-step verification first"
          actions={
            <LinkButton size="sm" to="/settings?tab=security">
              Turn on two-step verification
            </LinkButton>
          }
        >
          Inviting people and changing what they can do needs a code from your own authenticator app, so nobody can hand out access with a
          password alone.
        </Banner>
      )}
      <Card className="tm-card">
        <CardHeader
          title="People with access"
          subtitle={
            limits
              ? `Each person signs in with their own e-mail, password and authenticator, and can do only what you allow. Up to ${limits.maxMembers} people.`
              : 'Each person signs in with their own e-mail, password and authenticator, and can do only what you allow.'
          }
          actions={
            <Button variant="primary" disabled={locked} onClick={() => setInviting(true)}>
              Invite a person
            </Button>
          }
        />
        <CardBody>
          {q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load your team" />
          ) : (
            <DataTable
              caption="People with access"
              columns={memberColumns}
              rows={q.data?.members}
              loading={q.isPending}
              rowKey={(m) => m.id}
              empty={
                <EmptyState icon={null} title="Only you so far" description="Invite a colleague and choose exactly what they can do." />
              }
            />
          )}
        </CardBody>
      </Card>

      {q.data && q.data.invites.length > 0 && (
        <Card>
          <CardHeader title="Invitations" subtitle="A link works once and expires after 72 hours. Resending replaces the earlier link." />
          <CardBody>
            <DataTable caption="Invitations" columns={inviteColumns} rows={q.data.invites} rowKey={(i) => i.id} />
          </CardBody>
        </Card>
      )}

      <InviteDialog open={inviting} onClose={() => setInviting(false)} allowed={mine} />
      <EditAccessDialog member={editing} open={!!editing} onClose={() => setEditing(null)} allowed={mine} />
      <RemoveMemberDialog member={removing} open={!!removing} onClose={() => setRemoving(null)} />

      <ConfirmDialog
        open={!!resend}
        onClose={() => !working && setResend(null)}
        title="Resend this invitation?"
        description={resend ? `${resend.email} gets a new link and a fresh 72 hours. The earlier link stops working.` : ''}
        confirmLabel="Resend invitation"
        loading={working}
        onConfirm={async () => {
          setWorking(true);
          try {
            const r = await resendInvite(resend!.id);
            await refresh();
            toast(
              r.emailSent
                ? { title: 'Invitation sent again', tone: 'good' }
                : {
                    title: 'The new link was created, but the e-mail could not be sent',
                    description: 'Try Resend again in a minute.',
                    tone: 'bad',
                  },
            );
          } catch (e) {
            toast({ title: 'The invitation could not be re-sent', ...(isApiError(e) ? { description: e.message } : {}), tone: 'bad' });
          } finally {
            setWorking(false);
            setResend(null);
          }
        }}
      />
      <ConfirmDialog
        open={!!revoke}
        onClose={() => !working && setRevoke(null)}
        title="Revoke this invitation?"
        description={revoke ? `The link sent to ${revoke.email} stops working at once. You can invite them again later.` : ''}
        confirmLabel="Revoke invitation"
        danger
        loading={working}
        onConfirm={() =>
          act(
            () => revokeInvite(revoke!.id),
            'Invitation revoked',
            'The invitation could not be revoked',
            () => setRevoke(null),
          )
        }
      />
    </div>
  );
}
