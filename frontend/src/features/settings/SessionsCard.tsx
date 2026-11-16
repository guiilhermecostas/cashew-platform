import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionInfoDto } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardHeader, ConfirmDialog, EmptyState, Skeleton, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime, formatRelative } from '../../lib/format';
import { listSessions, revokeOtherSessions, revokeSession, sessionsKey } from './api';
import { describeUserAgent } from './describe';
import './settings.css';
import { t } from '../../i18n';

export function SessionsCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery({ queryKey: sessionsKey, queryFn: listSessions });
  const [target, setTarget] = useState<SessionInfoDto | null>(null);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const others = (q.data ?? []).filter((s) => !s.current);

  const onError = (title: string) => (e: unknown) => toast({ title, description: isApiError(e) ? e.message : undefined, tone: 'bad' });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeSession(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: sessionsKey });
      toast({ title: t('Device signed out'), tone: 'good' });
      setTarget(null);
    },
    onError: (e) => {
      onError(t('Could not sign out that device'))(e);
      setTarget(null);
    },
  });
  const revokeOthers = useMutation({
    mutationFn: revokeOtherSessions,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: sessionsKey });
      toast({ title: t('Signed out of all other devices'), tone: 'good' });
      setConfirmOthers(false);
    },
    onError: (e) => {
      onError(t('Could not sign out other devices'))(e);
      setConfirmOthers(false);
    },
  });

  return (
    <Card>
      <CardHeader
        title={t('Active sessions')}
        subtitle={t('Devices where you’re signed in.')}
        actions={
          <Button size="sm" disabled={others.length === 0} onClick={() => setConfirmOthers(true)}>
            {t('Sign out other devices')}
          </Button>
        }
      />
      {q.isPending && (
        <div className="card-body stack stack-2">
          <Skeleton height={16} width="60%" />
          <Skeleton height={16} width="45%" />
        </div>
      )}
      {q.isError && (
        <div className="card-body">
          <Banner
            tone="bad"
            title={t('We couldn’t load your sessions')}
            actions={
              <Button size="sm" onClick={() => void q.refetch()}>
                {t('Try again')}
              </Button>
            }
          >
            {q.error.message}
          </Banner>
        </div>
      )}
      {q.data && q.data.length === 0 && <EmptyState title={t('No active sessions')} />}
      {q.data && q.data.length > 0 && (
        <ul className="sessions" aria-label={t('Active sessions')}>
          {q.data.map((s) => (
            <li key={s.id} className="session">
              <div>
                <b>
                  {describeUserAgent(s.userAgent)}{' '}
                  {s.current && (
                    <Badge tone="good" dot>
                      {t('This device')}
                    </Badge>
                  )}
                </b>
                <span>
                  {t('{ip} · Active {active} · Signed in {signedIn}', {
                    ip: s.ip ?? t('Unknown IP'),
                    active: formatRelative(s.lastSeenAt),
                    signedIn: formatDateTime(s.createdAt),
                  })}
                </span>
              </div>
              {!s.current && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setTarget(s)}
                  aria-label={t('Sign out {device} ({ip})', { device: describeUserAgent(s.userAgent), ip: s.ip ?? t('unknown IP') })}
                >
                  {t('Sign out')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        danger
        loading={revoke.isPending}
        confirmLabel={t('Sign out device')}
        onConfirm={() => {
          if (target) revoke.mutate(target.id);
        }}
        title={t('Sign out this device?')}
        description={target ? t('{device} will need to sign in again.', { device: describeUserAgent(target.userAgent) }) : undefined}
      />
      <ConfirmDialog
        open={confirmOthers}
        onClose={() => setConfirmOthers(false)}
        danger
        loading={revokeOthers.isPending}
        confirmLabel={t('Sign out other devices')}
        onConfirm={() => revokeOthers.mutate()}
        title={t('Sign out all other devices?')}
        description={t('You’ll stay signed in here. Every other device will need to sign in again.')}
      />
    </Card>
  );
}
