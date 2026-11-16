import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WEBHOOK_LIMITS, type WebhookDto } from '@cashew/shared';
import { Banner, Button, Card, ConfirmDialog, EmptyState, useToast } from '../../components/ui';
import { ReauthDialog } from '../../components/ui/ReauthDialog';
import { SecretDialog } from '../../components/ui/SecretDialog';
import { isApiError } from '../../lib/api';
import { rich, t } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { useMode } from '../../lib/mode';
import { deleteWebhook, listWebhooks, rotateWebhookSecret, webhooksKey } from './api';
import { CreateWebhookDialog } from './CreateWebhookDialog';
import { WebhookEndpoint } from './WebhookEndpoint';
import { modeInSentence } from './modeText';
import './developers.css';

export { EVENT_LABELS } from './sharedTexts';
export { urlProblem } from './CreateWebhookDialog';

const MAX = WEBHOOK_LIMITS.maxEndpointsPerMode;

interface Shown {
  title: string;
  url: string;
  value: string;
  /** Set after a roll: until when the previous secret keeps signing next to the new one. */
  previousUntil?: string;
}

export function WebhooksPanel() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { mode } = useMode();
  const modeLabel = modeInSentence(mode);
  const mayManage = useAccess().can('webhooks:manage'); // reading the endpoints and their deliveries is a separate permission
  const q = useQuery({ queryKey: [...webhooksKey, mode], queryFn: () => listWebhooks(mode) });
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<Shown | null>(null);
  const [toDelete, setToDelete] = useState<WebhookDto | null>(null);
  const [toRoll, setToRoll] = useState<WebhookDto | null>(null);
  const [reauth, setReauth] = useState(false);
  const full = (q.data?.length ?? 0) >= MAX;

  const remove = useMutation({
    mutationFn: (id: string) => deleteWebhook(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: webhooksKey });
      toast({ title: t('Endpoint deleted'), tone: 'good' });
      setToDelete(null);
    },
    onError: (e) => {
      toast({ title: t('Could not delete the endpoint'), description: isApiError(e) ? e.message : undefined, tone: 'bad' });
      setToDelete(null);
    },
  });

  const roll = useMutation({
    mutationFn: (id: string) => rotateWebhookSecret(id),
    onSuccess: async (r) => {
      setReauth(false);
      setToRoll(null);
      setSecret({
        title: t('Your new signing secret'),
        url: r.webhook.url,
        value: r.signingSecret,
        previousUntil: r.previousSecretExpiresAt,
      });
      await qc.invalidateQueries({ queryKey: webhooksKey });
    },
    onError: (e) => {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setReauth(true); // step-up, then retry the same roll
        return;
      }
      toast({ title: t('Could not roll the secret'), description: isApiError(e) ? e.message : undefined, tone: 'bad' });
      setToRoll(null);
    },
  });

  return (
    <div className="stack">
      <div className="row between wrap" style={{ gap: 12 }}>
        <p className="muted" style={{ margin: 0, maxWidth: 600 }}>
          {mode === 'test'
            ? rich(
                'Webhook endpoints get a signed HTTPS request when something happens in your account, such as a payment succeeding. These are your <strong>{mode}</strong> mode endpoints; switch to Live in the header for live ones.',
                { strong: (c) => <strong>{c}</strong> },
                { mode: modeLabel },
              )
            : rich(
                'Webhook endpoints get a signed HTTPS request when something happens in your account, such as a payment succeeding. These are your <strong>{mode}</strong> mode endpoints.',
                { strong: (c) => <strong>{c}</strong> },
                { mode: modeLabel },
              )}
        </p>
        {mayManage && (
          <Button variant="primary" onClick={() => setCreating(true)} disabled={full}>
            {t('Add endpoint')}
          </Button>
        )}
      </div>
      {full && (
        <Banner tone="info">
          {t('You’ve reached the limit of {max} {mode} endpoints. Delete one to add another.', { max: MAX, mode: modeLabel })}
        </Banner>
      )}
      {q.isError && (
        <Banner
          tone="bad"
          title={t('We couldn’t load your endpoints')}
          actions={
            <Button size="sm" onClick={() => void q.refetch()}>
              {t('Try again')}
            </Button>
          }
        >
          {q.error.message}
        </Banner>
      )}
      {q.isPending && (
        <Card padded aria-busy="true">
          <div className="skeleton" style={{ height: 56 }} />
        </Card>
      )}
      {q.data && q.data.length === 0 && (
        <Card>
          <EmptyState
            icon={null}
            title={t('No {mode} webhook endpoints', { mode: modeLabel })}
            description={
              mayManage
                ? t('Add an endpoint to be notified about payments and payouts.')
                : t('Endpoints are added by people whose role includes managing webhooks.')
            }
            action={
              mayManage && (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  {t('Add endpoint')}
                </Button>
              )
            }
          />
        </Card>
      )}
      {q.data && q.data.length > 0 && (
        <Card>
          <ul className="hook-list" aria-label={t('{mode} webhook endpoints', { mode: modeLabel })}>
            {q.data.map((h) => (
              <WebhookEndpoint key={h.id} hook={h} onDelete={setToDelete} onRoll={setToRoll} />
            ))}
          </ul>
        </Card>
      )}

      <CreateWebhookDialog
        open={creating}
        mode={mode}
        onClose={() => setCreating(false)}
        onCreated={(w, s) => {
          setCreating(false);
          setSecret({ title: t('Your signing secret'), url: w.url, value: s });
          void qc.invalidateQueries({ queryKey: webhooksKey });
        }}
      />
      <SecretDialog
        open={!!secret}
        onClose={() => setSecret(null)}
        title={secret?.title ?? t('Your signing secret')}
        description={secret ? t('Use it to verify the signature of every request sent to {url}.', { url: secret.url }) : undefined}
        warning={t('Copy your signing secret now — you won’t see it again')}
        warningDetail={
          secret?.previousUntil
            ? t('Your previous secret keeps signing until {date}, next to this one, so you can deploy without downtime.', {
                date: formatDateTime(secret.previousUntil),
              })
            : t('Store it in your server’s secret manager, like a password. If it leaks, roll it from the endpoint.')
        }
        value={secret?.value}
        valueLabel={t('Signing secret')}
      />
      <ConfirmDialog
        open={!!toRoll && !reauth}
        onClose={() => setToRoll(null)}
        loading={roll.isPending}
        confirmLabel={t('Roll secret')}
        onConfirm={() => {
          if (toRoll) roll.mutate(toRoll.id);
        }}
        title={t('Roll the signing secret?')}
        description={
          toRoll
            ? t(
                'We’ll create a new secret for {url}. The current one keeps working for {hours} hours, so you can update your server without dropping events.',
                {
                  url: toRoll.url,
                  hours: WEBHOOK_LIMITS.rotationGraceHours,
                },
              )
            : undefined
        }
      />
      <ReauthDialog
        open={!!toRoll && reauth}
        onClose={() => {
          setReauth(false);
          setToRoll(null);
        }}
        description={t('Rolling a signing secret is a sensitive action. Confirm your password to continue.')}
        onSuccess={async () => {
          if (toRoll) await roll.mutateAsync(toRoll.id).catch(() => undefined);
        }}
      />
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        danger
        loading={remove.isPending}
        confirmLabel={t('Delete endpoint')}
        onConfirm={() => {
          if (toDelete) remove.mutate(toDelete.id);
        }}
        title={t('Delete this endpoint?')}
        description={
          toDelete
            ? t('{url} will stop receiving events and its delivery history is removed. This can’t be undone.', { url: toDelete.url })
            : undefined
        }
      />
    </div>
  );
}
