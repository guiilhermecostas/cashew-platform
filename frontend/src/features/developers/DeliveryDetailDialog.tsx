import { useQuery } from '@tanstack/react-query';
import type { WebhookAttemptDto } from '@cashew/shared';
import { Badge, Banner, Button, CopyButton, Dialog, Spinner } from '../../components/ui';
import { formatDateTime, formatRelative } from '../../lib/format';
import { deliveryKey, getDeliveryDetail } from './api';
import { ERROR_TEXT, attemptSucceeded, deliveryLabel, deliveryTone, noAnswerText, noBodyText, outcomeText } from './deliveryText';

/** The answer of the receiving server on one attempt. It is THEIR text: shown as plain text, never as markup, never turned into links. */
function Answer({ a }: { a: WebhookAttemptDto }) {
  if (!a.response) return <p className="attempt-none">{noAnswerText(a.error)}</p>;
  const r = a.response;
  return (
    <div className="attempt-answer">
      <div className="small muted">Answer from your server (shown as plain text)</div>
      {(r.contentType || r.location) && (
        <dl className="kv small">
          {r.contentType && (
            <>
              <dt>Content-Type</dt>
              <dd>{r.contentType}</dd>
            </>
          )}
          {r.location && (
            <>
              <dt>Location</dt>
              <dd>{r.location}</dd>
            </>
          )}
        </dl>
      )}
      {r.body !== null ? (
        <>
          <pre className="response-body" tabIndex={0} aria-label={`Response body of attempt ${a.attempt}`}>
            {r.body}
          </pre>
          {r.truncated && <p className="small muted">(truncated)</p>}
        </>
      ) : (
        <p className="small muted">{noBodyText(r.contentType)}</p>
      )}
    </div>
  );
}

function Attempt({ a }: { a: WebhookAttemptDto }) {
  const ok = attemptSucceeded(a);
  return (
    <li className="attempt">
      <div className="attempt-head">
        <strong>Attempt {a.attempt}</strong>
        <Badge tone={ok ? 'good' : 'bad'}>{ok ? 'Succeeded' : 'Failed'}</Badge>
        <span className="small muted">
          <time dateTime={a.at}>{formatDateTime(a.at)}</time>
          {a.durationMs !== null && ` · ${a.durationMs} ms`}
        </span>
      </div>
      <div className="small">
        {[a.responseStatus !== null ? `HTTP ${a.responseStatus}` : null, a.error ? ERROR_TEXT[a.error] : null]
          .filter(Boolean)
          .join(' · ') || 'Accepted'}
      </div>
      <Answer a={a} />
    </li>
  );
}

/** The eye: one delivery with the request we made and every attempt with what your server answered. */
export function DeliveryDetailDialog({
  webhookId,
  deliveryId,
  onClose,
}: {
  webhookId: string;
  deliveryId: string | null;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: deliveryKey(webhookId, deliveryId ?? ''),
    queryFn: () => getDeliveryDetail(webhookId, deliveryId!),
    enabled: !!deliveryId,
    // a delivery that is still being retried changes under the reader's eyes
    refetchInterval: (query) => (query.state.data?.delivery.status === 'scheduled' ? 5_000 : false),
  });
  const d = q.data?.delivery;
  const body = q.data ? JSON.stringify(q.data.request.body, null, 2) : '';
  return (
    <Dialog
      open={!!deliveryId}
      onClose={onClose}
      wide
      title="Delivery details"
      description={d ? `${d.eventType} · ${d.eventId}` : undefined}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {q.isPending && <Spinner label="Loading the delivery" />}
      {q.isError && <Banner tone="bad">{q.error.message}</Banner>}
      {q.data && d && (
        <div className="stack delivery-detail">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Badge tone={deliveryTone(d)}>{deliveryLabel(d)}</Badge>
            <span className="small muted">{[outcomeText(d), `Attempt ${d.attempt} of ${d.maxAttempts}`].filter(Boolean).join(' · ')}</span>
            {d.status === 'scheduled' && d.nextAttemptAt && (
              <span className="small delivery-next" title={formatDateTime(d.nextAttemptAt)}>
                Next attempt {formatRelative(d.nextAttemptAt)}
              </span>
            )}
          </div>

          <section aria-labelledby="dd-attempts">
            <h3 id="dd-attempts" className="deliveries-title">
              Attempts
            </h3>
            {q.data.attempts.length === 0 ? (
              <p className="small muted" style={{ margin: '4px 0 0' }}>
                {d.status === 'scheduled'
                  ? 'Waiting to be sent: no attempt has been made yet.'
                  : 'No attempt was recorded for this delivery.'}
              </p>
            ) : (
              <ol className="attempt-list" aria-label="Attempts">
                {q.data.attempts.map((a) => (
                  <Attempt key={a.id} a={a} />
                ))}
              </ol>
            )}
          </section>
          <section aria-labelledby="dd-request">
            <h3 id="dd-request" className="deliveries-title">
              Request
            </h3>
            <p className="small" style={{ margin: '4px 0' }}>
              <strong>{q.data.request.method}</strong> <span className="mono">{q.data.request.url}</span>
            </p>
            <dl className="kv small" aria-label="Request headers">
              {Object.entries(q.data.request.headers).map(([k, v]) => (
                <div key={k} className="kv-row">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <div className="row between" style={{ margin: '8px 0 6px' }}>
              <span className="small muted">This is the exact JSON that is sent as the request body.</span>
              <CopyButton value={body} label="Copy payload" variant="secondary" />
            </div>
            <pre className="payload-json" tabIndex={0} aria-label="Event payload JSON">
              <code>{body}</code>
            </pre>
          </section>
        </div>
      )}
    </Dialog>
  );
}
