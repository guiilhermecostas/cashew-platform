import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WebhookDeliveryDto, WebhookDto } from '@cashew/shared';
import { Badge, Banner, Button, Dialog, Spinner, Switch, useToast } from '../../components/ui';
import { CopyButton } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDate, formatDateTime, formatRelative } from '../../lib/format';
import { deliveriesKey, getWebhookEvent, listDeliveries, resendDelivery, sendTestEvent, setWebhookEnabled, webhooksKey } from './api';
import './developers.css';

const ERROR_TEXT: Record<NonNullable<WebhookDeliveryDto['error']>, string> = {
  http_error: 'Your endpoint answered with an error',
  redirect_not_followed: 'Redirect (we never follow redirects)',
  timeout: 'Timed out',
  connection_failed: 'Could not connect',
  dns_failed: 'DNS lookup failed',
  tls_error: 'TLS / certificate error',
  blocked_address: 'Address not allowed',
  invalid_url: 'URL not allowed',
  payload_too_large: 'Payload too large',
  endpoint_disabled: 'Endpoint was disabled',
  internal_error: 'Internal error, will retry',
};

export const deliveryTone = (d: Pick<WebhookDeliveryDto, 'status' | 'attempt'>) =>
  d.status === 'delivered' ? 'good' : d.status === 'failed' ? 'bad' : d.attempt > 0 ? 'warn' : 'info';
export const deliveryLabel = (d: Pick<WebhookDeliveryDto, 'status' | 'attempt'>) =>
  d.status === 'delivered' ? 'Delivered' : d.status === 'failed' ? 'Failed' : d.attempt > 0 ? 'Retrying' : 'Scheduled';

/** "HTTP 500", "Timed out"… the one-line outcome of the last attempt. */
export const outcomeText = (d: Pick<WebhookDeliveryDto, 'responseStatus' | 'error'>) =>
  d.error && d.error !== 'http_error' && d.error !== 'redirect_not_followed'
    ? ERROR_TEXT[d.error]
    : d.responseStatus !== null
      ? `HTTP ${d.responseStatus}${d.error === 'redirect_not_followed' ? ' (redirect not followed)' : ''}`
      : null;

function PayloadDialog({ webhookId, eventId, onClose }: { webhookId: string; eventId: string | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['developers', 'webhooks', webhookId, 'event', eventId],
    queryFn: () => getWebhookEvent(webhookId, eventId!),
    enabled: !!eventId,
  });
  const text = q.data ? JSON.stringify(q.data.payload, null, 2) : '';
  return (
    <Dialog
      open={!!eventId}
      onClose={onClose}
      wide
      title="Event payload"
      description={q.data ? `${q.data.type} · ${eventId}` : undefined}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {q.isPending && <Spinner label="Loading the payload" />}
      {q.isError && <Banner tone="bad">{q.error.message}</Banner>}
      {q.data && (
        <div className="payload">
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="small muted">This is the exact JSON that is sent as the request body.</span>
            <CopyButton value={text} label="Copy payload" variant="secondary" />
          </div>
          <pre className="payload-json" tabIndex={0} aria-label="Event payload JSON">
            <code>{text}</code>
          </pre>
        </div>
      )}
    </Dialog>
  );
}

function Deliveries({ hook }: { hook: WebhookDto }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [viewing, setViewing] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: deliveriesKey(hook.id),
    queryFn: ({ pageParam }) => listDeliveries(hook.id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // retries are scheduled in the background: keep the list fresh while it is open
    refetchInterval: 15_000,
  });
  const resend = useMutation({
    mutationFn: (id: string) => resendDelivery(hook.id, id),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: deliveriesKey(hook.id) });
      await qc.invalidateQueries({ queryKey: webhooksKey });
      toast({
        title: r.delivery.status === 'delivered' ? 'Event resent and delivered' : 'Event resent, your endpoint did not accept it',
        ...(outcomeText(r.delivery) ? { description: outcomeText(r.delivery)! } : {}),
        tone: r.delivery.status === 'delivered' ? 'good' : 'bad',
      });
    },
    onError: (e) => toast({ title: 'Could not resend the event', description: isApiError(e) ? e.message : undefined, tone: 'bad' }),
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="deliveries" aria-label={`Recent deliveries for ${hook.url}`} role="group">
      <h3 className="deliveries-title">Recent deliveries</h3>
      {q.isPending && <div className="skeleton" style={{ height: 40 }} aria-busy="true" />}
      {q.isError && (
        <Banner
          tone="bad"
          title="We couldn’t load the deliveries"
          actions={
            <Button size="sm" onClick={() => void q.refetch()}>
              Try again
            </Button>
          }
        >
          {q.error.message}
        </Banner>
      )}
      {q.data && rows.length === 0 && (
        <p className="muted small" style={{ margin: 0 }}>
          Nothing has been sent to this endpoint yet. Use “Send test event” to try it.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="delivery-list">
          {rows.map((d) => {
            const outcome = outcomeText(d);
            return (
              <li key={d.id} className="delivery">
                <div className="delivery-main">
                  <code className="delivery-type">{d.eventType}</code>
                  <Badge tone={deliveryTone(d)}>{deliveryLabel(d)}</Badge>
                </div>
                <div className="delivery-meta small muted">
                  {outcome && <span>{outcome}</span>}
                  {d.durationMs !== null && <span>{d.durationMs} ms</span>}
                  <span>
                    Attempt {d.attempt} of {d.maxAttempts}
                  </span>
                  <span title={formatDateTime(d.lastAttemptAt ?? d.createdAt)}>{formatRelative(d.lastAttemptAt ?? d.createdAt)}</span>
                  {d.status === 'scheduled' && d.nextAttemptAt && (
                    <span className="delivery-next" title={formatDateTime(d.nextAttemptAt)}>
                      {d.attempt > 0 ? `Next attempt ${formatRelative(d.nextAttemptAt)}` : 'Waiting to be sent'}
                    </span>
                  )}
                </div>
                <div className="delivery-actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setViewing(d.eventId)}
                    aria-label={`View payload of ${d.eventType} ${d.eventId}`}
                  >
                    View payload
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!hook.enabled || resend.isPending}
                    onClick={() => resend.mutate(d.id)}
                    aria-label={`Resend ${d.eventType} ${d.eventId}`}
                  >
                    Resend
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {q.hasNextPage && (
        <Button size="sm" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
          Load more
        </Button>
      )}
      <PayloadDialog webhookId={hook.id} eventId={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

export function WebhookEndpoint({
  hook,
  onDelete,
  onRoll,
}: {
  hook: WebhookDto;
  onDelete: (h: WebhookDto) => void;
  onRoll: (h: WebhookDto) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<WebhookDeliveryDto | null>(null);
  const host = (() => {
    try {
      return new URL(hook.url).host;
    } catch {
      return hook.url;
    }
  })();
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: webhooksKey });
    await qc.invalidateQueries({ queryKey: deliveriesKey(hook.id) });
  };
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setWebhookEnabled(hook.id, enabled),
    onSuccess: async (w) => {
      await refresh();
      toast({ title: w.enabled ? 'Endpoint enabled' : 'Endpoint disabled', tone: 'good' });
    },
    onError: (e) => toast({ title: 'Could not update the endpoint', description: isApiError(e) ? e.message : undefined, tone: 'bad' }),
  });
  const test = useMutation({
    mutationFn: () => sendTestEvent(hook.id),
    onSuccess: async (r) => {
      setResult(r.delivery);
      setOpen(true);
      await refresh();
    },
    onError: (e) => toast({ title: 'Could not send the test event', description: isApiError(e) ? e.message : undefined, tone: 'bad' }),
  });

  const last = hook.lastDelivery;
  const autoDisabled = !hook.enabled && hook.disabledReason === 'consecutive_failures';
  const bodyId = `hook-${hook.id}-deliveries`;

  return (
    <li className="hook" data-testid="webhook-endpoint">
      <div className="hook-head">
        <div style={{ minWidth: 0 }}>
          <div className="hook-title">
            <span className="hook-url">{hook.url}</span>
            {hook.enabled ? (
              <Badge tone="good" dot>
                Active
              </Badge>
            ) : (
              <Badge tone={autoDisabled ? 'bad' : 'neutral'}>{autoDisabled ? 'Disabled (failing)' : 'Disabled'}</Badge>
            )}
          </div>
          <ul className="chip-flow hook-events" aria-label="Subscribed events">
            {hook.events.map((e) => (
              <li key={e} className="chip">
                {e}
              </li>
            ))}
          </ul>
          <div className="muted small hook-sub">
            <span>Added {formatDate(hook.createdAt)}</span>
            <span>
              {last
                ? `Last delivery: ${deliveryLabel({ status: last.status, attempt: 1 }).toLowerCase()}${last.responseStatus !== null ? ` · HTTP ${last.responseStatus}` : ''} · ${formatRelative(last.at)}`
                : 'No deliveries yet'}
            </span>
            {hook.previousSecretExpiresAt && <span>Previous secret still valid until {formatDateTime(hook.previousSecretExpiresAt)}</span>}
          </div>
        </div>
        <div className="hook-controls">
          <Switch
            checked={hook.enabled}
            disabled={toggle.isPending}
            onChange={(v) => toggle.mutate(v)}
            label={
              <>
                {hook.enabled ? 'Enabled' : 'Disabled'}
                <span className="sr-only"> for {host}</span>
              </>
            }
          />
        </div>
      </div>

      {autoDisabled && (
        <Banner
          tone="warn"
          title="Disabled after repeated failures"
          actions={
            <Button size="sm" variant="primary" loading={toggle.isPending} onClick={() => toggle.mutate(true)}>
              Re-enable
            </Button>
          }
        >
          {hook.consecutiveFailures} deliveries in a row failed after all retries, so we stopped sending. Fix your endpoint, send a test
          event, then re-enable it.
        </Banner>
      )}
      {result && (
        <Banner
          tone={result.status === 'delivered' ? 'good' : 'bad'}
          title={result.status === 'delivered' ? 'Test event delivered' : 'Test event failed'}
          onDismiss={() => setResult(null)}
        >
          {[outcomeText(result), result.durationMs !== null ? `${result.durationMs} ms` : null].filter(Boolean).join(' · ') ||
            'Your endpoint accepted the request.'}
        </Banner>
      )}

      <div className="hook-actions">
        <Button
          size="sm"
          onClick={() => test.mutate()}
          loading={test.isPending}
          loadingLabel="Sending…"
          aria-label={`Send test event to ${host}`}
        >
          Send test event
        </Button>
        <Button size="sm" onClick={() => onRoll(hook)} aria-label={`Roll signing secret of ${host}`}>
          Roll secret
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDelete(hook)} aria-label={`Delete endpoint ${host}`}>
          Delete
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="hook-expand"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide deliveries' : 'Recent deliveries'}
        </Button>
      </div>
      {open && (
        <div id={bodyId}>
          <Deliveries hook={hook} />
        </div>
      )}
    </li>
  );
}
