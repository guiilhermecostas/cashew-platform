import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isFullTeamAccess, isSubset, type TeamInviteDto, type TeamInviteStatus, type TeamMemberDto } from '@cashew/shared';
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
import { msg, t } from '../../i18n';
import { accessLabel, permissionLabel } from './sharedTexts';

const SHOWN_CHIPS = 3;
const STATUS: Record<TeamInviteStatus, { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' }> = {
  pending: { label: msg('Pending'), tone: 'warn' },
  accepted: { label: msg('Accepted'), tone: 'good' },
  expired: { label: msg('Expired'), tone: 'neutral' },
  revoked: { label: msg('Revoked'), tone: 'bad' },
};

/** What someone may do: "Full access", or the first few permissions and a count (the whole list is in Edit access). */
export function AccessChips({ permissions }: { permissions: TeamMemberDto['permissions'] }) {
  if (isFullTeamAccess(permissions)) return <Badge tone="brand">{t('Full access')}</Badge>;
  const shown = permissions.slice(0, SHOWN_CHIPS);
  const rest = permissions.length - shown.length;
  return (
    <div className="tm-chips" title={permissions.map((p) => permissionLabel(p)).join(', ')}>
      {shown.map((p) => (
        <Badge key={p}>{permissionLabel(p)}</Badge>
      ))}
      {rest > 0 && <Badge>{t('+{n} more', { n: rest })}</Badge>}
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
      header: t('Person'),
      cell: (m) => (
        <div className="tm-person">
          <span className="trunc">
            {m.name}
            {m.you && <span className="muted"> {t('(you)')}</span>}
          </span>
          <span className="muted small trunc">{m.email}</span>
        </div>
      ),
    },
    { key: 'role', header: t('Role'), cell: (m) => <Badge tone={m.role === 'owner' ? 'brand' : 'neutral'}>{accessLabel(m.label)}</Badge> },
    {
      key: 'access',
      header: t('Access'),
      cell: (m) =>
        m.role === 'owner' ? <span className="muted small">{t('Everything')}</span> : <AccessChips permissions={m.permissions} />,
    },
    {
      key: 'twostep',
      header: t('Two-step'),
      cell: (m) => <Badge tone={m.mfaEnabled ? 'good' : 'warn'}>{m.mfaEnabled ? t('On') : t('Off')}</Badge>,
    },
    {
      key: 'last',
      header: t('Last sign-in'),
      cell: (m) =>
        m.lastLoginAt ? <span className="nowrap">{formatDateTime(m.lastLoginAt)}</span> : <span className="muted">{t('Never')}</span>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('Actions')}</span>,
      align: 'right',
      cell: (m) =>
        m.you || m.role === 'owner' ? null : !within(m.permissions) ? (
          <span className="muted small">{t('Higher access')}</span>
        ) : (
          <div className="tm-actions">
            <Button size="sm" disabled={locked} onClick={() => setEditing(m)} aria-label={t('Edit access of {name}', { name: m.name })}>
              {t('Edit access')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={locked}
              onClick={() => setRemoving(m)}
              aria-label={t('Remove {name}', { name: m.name })}
            >
              {t('Remove')}
            </Button>
          </div>
        ),
    },
  ];

  const inviteColumns: Array<Column<TeamInviteDto>> = [
    { key: 'email', header: t('E-mail'), cell: (i) => <span className="trunc">{i.email}</span> },
    { key: 'access', header: t('Access'), cell: (i) => <AccessChips permissions={i.permissions} /> },
    { key: 'status', header: t('Status'), cell: (i) => <Badge tone={STATUS[i.status].tone}>{t(STATUS[i.status].label)}</Badge> },
    { key: 'by', header: t('Invited by'), cell: (i) => <span className="trunc">{i.invitedBy}</span> },
    { key: 'expires', header: t('Expires'), cell: (i) => <span className="nowrap">{formatDateTime(i.expiresAt)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('Actions')}</span>,
      align: 'right',
      cell: (i) =>
        (i.status === 'pending' || i.status === 'expired') && within(i.permissions) ? (
          <div className="tm-actions">
            <Button
              size="sm"
              disabled={blocked}
              onClick={() => setResend(i)}
              aria-label={t('Resend the invitation to {email}', { email: i.email })}
            >
              {t('Resend')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={blocked}
              onClick={() => setRevoke(i)}
              aria-label={t('Revoke the invitation to {email}', { email: i.email })}
            >
              {t('Revoke')}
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
          title={t('Turn on two-step verification first')}
          actions={
            <LinkButton size="sm" to="/settings?tab=security">
              {t('Turn on two-step verification')}
            </LinkButton>
          }
        >
          {t(
            'Inviting people and changing what they can do needs a code from your own authenticator app, so nobody can hand out access with a password alone.',
          )}
        </Banner>
      )}
      <Card className="tm-card">
        <CardHeader
          title={t('People with access')}
          subtitle={
            limits
              ? t(
                  'Each person signs in with their own e-mail, password and authenticator, and can do only what you allow. Up to {n} people.',
                  { n: limits.maxMembers },
                )
              : t('Each person signs in with their own e-mail, password and authenticator, and can do only what you allow.')
          }
          actions={
            <Button variant="primary" disabled={locked} onClick={() => setInviting(true)}>
              {t('Invite a person')}
            </Button>
          }
        />
        <CardBody>
          {q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load your team')} />
          ) : (
            <DataTable
              caption={t('People with access')}
              columns={memberColumns}
              rows={q.data?.members}
              loading={q.isPending}
              rowKey={(m) => m.id}
              empty={
                <EmptyState
                  icon={null}
                  title={t('Only you so far')}
                  description={t('Invite a colleague and choose exactly what they can do.')}
                />
              }
            />
          )}
        </CardBody>
      </Card>

      {q.data && q.data.invites.length > 0 && (
        <Card>
          <CardHeader
            title={t('Invitations')}
            subtitle={t('A link works once and expires after 72 hours. Resending replaces the earlier link.')}
          />
          <CardBody>
            <DataTable caption={t('Invitations')} columns={inviteColumns} rows={q.data.invites} rowKey={(i) => i.id} />
          </CardBody>
        </Card>
      )}

      <InviteDialog open={inviting} onClose={() => setInviting(false)} allowed={mine} />
      <EditAccessDialog member={editing} open={!!editing} onClose={() => setEditing(null)} allowed={mine} />
      <RemoveMemberDialog member={removing} open={!!removing} onClose={() => setRemoving(null)} />

      <ConfirmDialog
        open={!!resend}
        onClose={() => !working && setResend(null)}
        title={t('Resend this invitation?')}
        description={
          resend ? t('{email} gets a new link and a fresh 72 hours. The earlier link stops working.', { email: resend.email }) : ''
        }
        confirmLabel={t('Resend invitation')}
        loading={working}
        onConfirm={async () => {
          setWorking(true);
          try {
            const r = await resendInvite(resend!.id);
            await refresh();
            toast(
              r.emailSent
                ? { title: t('Invitation sent again'), tone: 'good' }
                : {
                    title: t('The new link was created, but the e-mail could not be sent'),
                    description: t('Try Resend again in a minute.'),
                    tone: 'bad',
                  },
            );
          } catch (e) {
            toast({ title: t('The invitation could not be re-sent'), ...(isApiError(e) ? { description: e.message } : {}), tone: 'bad' });
          } finally {
            setWorking(false);
            setResend(null);
          }
        }}
      />
      <ConfirmDialog
        open={!!revoke}
        onClose={() => !working && setRevoke(null)}
        title={t('Revoke this invitation?')}
        description={
          revoke ? t('The link sent to {email} stops working at once. You can invite them again later.', { email: revoke.email }) : ''
        }
        confirmLabel={t('Revoke invitation')}
        danger
        loading={working}
        onConfirm={() =>
          act(
            () => revokeInvite(revoke!.id),
            t('Invitation revoked'),
            t('The invitation could not be revoked'),
            () => setRevoke(null),
          )
        }
      />
    </div>
  );
}
