import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionInfoDto } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardHeader, ConfirmDialog, EmptyState, Skeleton, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime, formatRelative } from '../../lib/format';
import { listSessions, revokeOtherSessions, revokeSession, sessionsKey } from './api';
import { describeUserAgent } from './describe';
import './settings.css';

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
      toast({ title: 'Device signed out', tone: 'good' });
      setTarget(null);
    },
    onError: (e) => {
      onError('Could not sign out that device')(e);
      setTarget(null);
    },
  });
  const revokeOthers = useMutation({
    mutationFn: revokeOtherSessions,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: sessionsKey });
      toast({ title: 'Signed out of all other devices', tone: 'good' });
      setConfirmOthers(false);
    },
    onError: (e) => {
      onError('Could not sign out other devices')(e);
      setConfirmOthers(false);
    },
  });

  return (
    <Card>
      <CardHeader
        title="Active sessions"
        subtitle="Devices where you’re signed in."
        actions={
          <Button size="sm" disabled={others.length === 0} onClick={() => setConfirmOthers(true)}>
            Sign out other devices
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
            title="We couldn’t load your sessions"
            actions={
              <Button size="sm" onClick={() => void q.refetch()}>
                Try again
              </Button>
            }
          >
            {q.error.message}
          </Banner>
        </div>
      )}
      {q.data && q.data.length === 0 && <EmptyState title="No active sessions" />}
      {q.data && q.data.length > 0 && (
        <ul className="sessions" aria-label="Active sessions">
          {q.data.map((s) => (
            <li key={s.id} className="session">
              <div>
                <b>
                  {describeUserAgent(s.userAgent)}{' '}
                  {s.current && (
                    <Badge tone="good" dot>
                      This device
                    </Badge>
                  )}
                </b>
                <span>
                  {s.ip ?? 'Unknown IP'} · Active {formatRelative(s.lastSeenAt)} · Signed in {formatDateTime(s.createdAt)}
                </span>
              </div>
              {!s.current && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setTarget(s)}
                  aria-label={`Sign out ${describeUserAgent(s.userAgent)} (${s.ip ?? 'unknown IP'})`}
                >
                  Sign out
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
        confirmLabel="Sign out device"
        onConfirm={() => {
          if (target) revoke.mutate(target.id);
        }}
        title="Sign out this device?"
        description={target ? `${describeUserAgent(target.userAgent)} will need to sign in again.` : undefined}
      />
      <ConfirmDialog
        open={confirmOthers}
        onClose={() => setConfirmOthers(false)}
        danger
        loading={revokeOthers.isPending}
        confirmLabel="Sign out other devices"
        onConfirm={() => revokeOthers.mutate()}
        title="Sign out all other devices?"
        description="You’ll stay signed in here. Every other device will need to sign in again."
      />
    </Card>
  );
}
