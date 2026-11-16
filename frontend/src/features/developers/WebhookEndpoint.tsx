import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { WebhookDeliveryDto, WebhookDto } from '@cashew/shared';
import { WEBHOOK_EVENT_TYPES } from '@cashew/shared';
import { Badge, Banner, Button, Icon, Select, Switch, Tooltip, useToast } from '../../components/ui';
import { useAccess } from '../../lib/access';
import { isApiError } from '../../lib/api';
import { formatDate, formatDateTime, formatRelative } from '../../lib/format';
import { deliveriesKey, listDeliveries, resendDelivery, setWebhookEnabled, webhooksKey } from './api';
import { DELIVERY_STATUS_FILTERS, deliveryLabel, deliveryTone, outcomeText } from './deliveryText';
import { DeliveryDetailDialog } from './DeliveryDetailDialog';
import { RetryDialog } from './RetryDialog';
import { retryShort } from './retry';
import { TestEventDialog } from './TestEventDialog';
import './developers.css';

export { deliveryLabel, deliveryTone, outcomeText } from './deliveryText';

function Deliveries({ hook }: { hook: WebhookDto }) {
  const mayManage = useAccess().can('webhooks:manage');
  const qc = useQueryClient();
  const { toast } = useToast();
  const [viewing, setViewing] = useState<string | null>(null);
  // The log's filters. A new filter is a new query, so the pager starts again from the newest delivery.
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const filtered = status !== '' || type !== '';
  const q = useInfiniteQuery({
    queryKey: [...deliveriesKey(hook.id), { status, type }],
    queryFn: ({ pageParam }) => listDeliveries(hook.id, { status, type }, pageParam),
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
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="deliveries-title">Delivery log</h3>
        <div className="delivery-filters">
          <Select
            label="Status"
            hideLabel
            name="delivery-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={DELIVERY_STATUS_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
          />
          <Select
            label="Event type"
            hideLabel
            name="delivery-type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            options={[{ value: '', label: 'All event types' }, ...WEBHOOK_EVENT_TYPES.map((t) => ({ value: t, label: t }))]}
          />
        </div>
      </div>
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
          {filtered
            ? 'No deliveries match these filters.'
            : `Nothing has been sent to this endpoint yet.${mayManage ? ' Use “Send test event” to try it.' : ''}`}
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
                  <Tooltip content="View request and response">
                    <button type="button" className="icon-btn" aria-label="View request and response" onClick={() => setViewing(d.id)}>
                      <Icon name="eye" />
                    </button>
                  </Tooltip>
                  {mayManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!hook.enabled || resend.isPending}
                      onClick={() => resend.mutate(d.id)}
                      aria-label={`Resend ${d.eventType} ${d.eventId}`}
                    >
                      Resend
                    </Button>
                  )}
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
      <DeliveryDetailDialog webhookId={hook.id} deliveryId={viewing} onClose={() => setViewing(null)} />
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
  const mayManage = useAccess().can('webhooks:manage');
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<WebhookDeliveryDto | null>(null);
  const [testing, setTesting] = useState(false);
  const [editingRetry, setEditingRetry] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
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
            <span>Retries: {retryShort(hook.retry)}</span>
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
            disabled={toggle.isPending || !mayManage}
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
            mayManage && (
              <Button size="sm" variant="primary" loading={toggle.isPending} onClick={() => toggle.mutate(true)}>
                Re-enable
              </Button>
            )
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
        {mayManage && (
          <>
            <Button size="sm" onClick={() => setTesting(true)} aria-label={`Send test event to ${host}`}>
              Send test event
            </Button>
            <Button size="sm" onClick={() => setEditingRetry(true)} aria-label={`Retry settings of ${host}`}>
              Retry settings
            </Button>
            <Button size="sm" onClick={() => onRoll(hook)} aria-label={`Roll signing secret of ${host}`}>
              Roll secret
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onDelete(hook)} aria-label={`Delete endpoint ${host}`}>
              Delete
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="hook-expand"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide delivery log' : 'Delivery log'}
        </Button>
      </div>
      {open && (
        <div id={bodyId}>
          <Deliveries hook={hook} />
        </div>
      )}
      <TestEventDialog
        hook={hook}
        open={testing}
        onClose={() => setTesting(false)}
        onSent={(d) => {
          setTesting(false);
          setResult(d);
          setDetail(d.id); // the answer of the server, at once
          void refresh();
        }}
      />
      <RetryDialog hook={hook} open={editingRetry} onClose={() => setEditingRetry(false)} />
      <DeliveryDetailDialog webhookId={hook.id} deliveryId={detail} onClose={() => setDetail(null)} />
    </li>
  );
}
