import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebhookAttemptDto, WebhookDeliveryDto, WebhookDto } from '@cashew/shared';
import { memberSession, mockApi, renderApp, session } from '../../test/helpers';
import { retryShort, retrySummary, waitText } from './retry';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('cw.mode');
});

const W = '/api/developers/webhooks';
const hook = (over: Partial<WebhookDto> = {}): WebhookDto => ({
  id: 'whk_1',
  url: 'https://hooks.example.com/cashew',
  mode: 'test',
  events: ['payment.succeeded'],
  enabled: true,
  disabledReason: null,
  consecutiveFailures: 0,
  retry: { maxAttempts: 8, delaySeconds: null },
  previousSecretExpiresAt: null,
  lastDelivery: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
const delivery = (over: Partial<WebhookDeliveryDto> = {}): WebhookDeliveryDto => ({
  id: 'dlv_1',
  eventId: 'evt_aaaaaaaaaaaaaaaaaaaaaa',
  eventType: 'payment.succeeded',
  status: 'failed',
  attempt: 2,
  maxAttempts: 3,
  nextAttemptAt: null,
  responseStatus: 500,
  durationMs: 80,
  error: 'http_error',
  createdAt: '2026-11-01T10:00:00.000Z',
  lastAttemptAt: '2026-11-01T10:00:31.000Z',
  deliveredAt: null,
  ...over,
});
const attempt = (over: Partial<WebhookAttemptDto> = {}): WebhookAttemptDto => ({
  id: 'att_1',
  attempt: 1,
  at: '2026-11-01T10:00:01.000Z',
  responseStatus: 500,
  durationMs: 80,
  error: 'http_error',
  response: { contentType: 'text/html', location: null, body: 'Server exploded', truncated: false },
  ...over,
});
const detail = (attempts: WebhookAttemptDto[], d: Partial<WebhookDeliveryDto> = {}) => ({
  delivery: delivery(d),
  request: {
    method: 'POST',
    url: 'https://hooks.example.com/cashew',
    headers: {
      'Content-Type': 'application/json',
      'Cash.ew-Event-Type': 'payment.succeeded',
      'Cash.ew-Signature': 't=<timestamp>,v1=<signature>',
    },
    body: { id: 'evt_aaaaaaaaaaaaaaaaaaaaaa', type: 'payment.succeeded' },
  },
  attempts,
});

describe('retry wording (built from the shared numbers)', () => {
  it('says the policy in plain words', () => {
    expect(waitText(30)).toBe('30 seconds');
    expect(waitText(60)).toBe('1 minute');
    expect(waitText(3600)).toBe('1 hour');
    expect(retrySummary({ maxAttempts: 8, delaySeconds: 30 })).toBe(
      'If a delivery fails we try again after 30 seconds, up to 8 attempts in total.',
    );
    expect(retrySummary({ maxAttempts: 8, delaySeconds: null })).toMatch(
      /after 1 minute, then 5 minutes, then 30 minutes, and so on, up to 8 attempts/,
    );
    expect(retrySummary({ maxAttempts: 1, delaySeconds: null })).toMatch(/not retried/);
    expect(retryShort({ maxAttempts: 3, delaySeconds: 30 })).toBe('3 attempts, every 30 s');
    expect(retryShort({ maxAttempts: 8, delaySeconds: null })).toBe('8 attempts, progressive');
  });
});

describe('retry settings of an endpoint', () => {
  it('shows the policy on the card, edits it (30 seconds, 3 attempts) and saves it with PATCH { retry }', async () => {
    const user = userEvent.setup();
    let current = hook();
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === `${W}/whk_1` && init.method === 'PATCH') {
        current = hook({ retry: (JSON.parse(init.body as string) as { retry: WebhookDto['retry'] }).retry });
        return { body: current };
      }
      if (url.startsWith(W)) return { body: { data: [current] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    expect(await screen.findByText('Retries: 8 attempts, progressive')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Retry settings of hooks\.example\.com/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Retry settings' });
    const attempts = within(dlg).getByLabelText('Attempts');
    const wait = within(dlg).getByLabelText('Wait between attempts');
    expect([...(attempts as HTMLSelectElement).options].map((o) => o.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect([...(wait as HTMLSelectElement).options].map((o) => o.value)).toEqual(['progressive', '30', '60', '300', '900', '3600']);
    expect(within(dlg).getByRole('button', { name: 'Save' })).toBeDisabled(); // nothing changed yet
    await user.selectOptions(wait, '30');
    await user.selectOptions(attempts, '3');
    expect(within(dlg).getByTestId('retry-summary')).toHaveTextContent(
      'If a delivery fails we try again after 30 seconds, up to 3 attempts in total.',
    );
    expect(within(dlg).getByText(/Lowering the attempts also applies to deliveries that are still waiting/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ retry: { maxAttempts: 3, delaySeconds: 30 } }));
    expect(await screen.findByText('Retries: 3 attempts, every 30 s')).toBeInTheDocument();
  });

  it('one attempt means never retry: the wait is not asked', async () => {
    const user = userEvent.setup();
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith(W)) return { body: { data: [hook()] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: /Retry settings of hooks\.example\.com/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Retry settings' });
    await user.selectOptions(within(dlg).getByLabelText('Attempts'), '1');
    expect(within(dlg).getByLabelText('Wait between attempts')).toBeDisabled();
    expect(within(dlg).getByTestId('retry-summary')).toHaveTextContent('not retried');
  });

  it('is read-only for a member without webhooks:manage: the policy is visible, nothing can be changed', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: memberSession(['webhooks:read']) };
      if (url.startsWith(W)) return { body: { data: [hook({ retry: { maxAttempts: 3, delaySeconds: 30 } })] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    expect(await screen.findByText('Retries: 3 attempts, every 30 s')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry settings of/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send test event to/ })).not.toBeInTheDocument();
  });

  it('a new endpoint can choose its retries under "Advanced"; the default sends nothing extra', async () => {
    const user = userEvent.setup();
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === W && init.method === 'POST') return { status: 201, body: { webhook: hook(), signingSecret: 'cwhs_x'.padEnd(40, 'x') } };
      if (url.startsWith(W)) return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click((await screen.findAllByRole('button', { name: 'Add endpoint' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    await user.type(within(dlg).getByLabelText('Endpoint URL'), 'https://hooks.example.com/cashew');
    await user.click(within(dlg).getByText('Advanced: retries'));
    await user.selectOptions(within(dlg).getByLabelText('Wait between attempts'), '30');
    await user.selectOptions(within(dlg).getByLabelText('Attempts'), '3');
    await user.click(within(dlg).getByRole('button', { name: 'Add endpoint' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'POST' && c.url === W)).toBe(true));
    expect((m.calls.find((c) => c.method === 'POST' && c.url === W)!.body as { retry: unknown }).retry).toEqual({
      maxAttempts: 3,
      delaySeconds: 30,
    });
  });
});

describe('test events', () => {
  const run = async (h: WebhookDto) => {
    const user = userEvent.setup();
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === `${W}/${h.id}/test` && init.method === 'POST')
        return { body: { delivery: delivery({ status: 'delivered', error: null, responseStatus: 200 }) } };
      if (url.startsWith(`${W}/${h.id}/deliveries/dlv_1`))
        return { body: detail([attempt({ responseStatus: 200, error: null })], { status: 'delivered', error: null }) };
      if (url.startsWith(W)) return { body: { data: [h] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: /Send test event to/ }));
    return { user, m, dlg: await screen.findByRole('dialog', { name: 'Send a test event' }) };
  };

  it('a TEST endpoint can send the connection test or a sample of each real event, and says samples are simulated', async () => {
    const { user, m, dlg } = await run(hook());
    expect(
      within(dlg)
        .getAllByRole('radio')
        .map((r) => (r as HTMLInputElement).value),
    ).toEqual(['webhook.test', 'payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed']);
    expect(within(dlg).getByRole('radio', { name: /Connection test/ })).toBeChecked();
    expect(within(dlg).getByText(/"simulated": true/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole('radio', { name: /payout\.paid/ }));
    await user.click(within(dlg).getByRole('button', { name: 'Send test event' }));
    await waitFor(() => expect(m.calls.find((c) => c.url === `${W}/whk_1/test`)!.body).toEqual({ type: 'payout.paid' }));
  });

  it('a LIVE endpoint is offered only the connection test, with the reason', async () => {
    localStorage.setItem('cw.mode', 'live');
    const user = userEvent.setup();
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === `${W}/whk_1/test` && init.method === 'POST')
        return { body: { delivery: delivery({ status: 'delivered', error: null, responseStatus: 200 }) } };
      if (url.startsWith(`${W}/whk_1/deliveries/dlv_1`)) return { body: detail([], { status: 'delivered', error: null }) };
      if (url.startsWith(W)) return { body: { data: [hook({ mode: 'live' })] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: /Send test event to/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Send a test event' });
    expect(within(dlg).getAllByRole('radio')).toHaveLength(1);
    expect(within(dlg).getByText(/only sent to Test endpoints/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Send test event' }));
    await waitFor(() => expect(m.calls.find((c) => c.url === `${W}/whk_1/test`)!.body).toEqual({ type: 'webhook.test' }));
  });
});

describe('the delivery log', () => {
  const open = async (impl: (url: string) => unknown) => {
    const user = userEvent.setup();
    const m = mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      const r = impl(url);
      if (r) return r as { body: unknown };
      if (url.startsWith(W)) return { body: { data: [hook()] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: 'Delivery log' }));
    return { user, m };
  };

  it('filters by status and by event type through the query, and says so when nothing matches', async () => {
    const { user, m } = await open((url) =>
      url.startsWith(`${W}/whk_1/deliveries`)
        ? { body: { data: url.includes('status=failed') && url.includes('type=payout.paid') ? [] : [delivery()], nextCursor: null } }
        : undefined,
    );
    await screen.findByRole('button', { name: 'View request and response' });
    await user.selectOptions(screen.getByLabelText('Status'), 'failed');
    await waitFor(() => expect(m.calls.some((c) => c.url.includes('/deliveries') && c.url.includes('status=failed'))).toBe(true));
    await user.selectOptions(screen.getByLabelText('Event type'), 'payout.paid');
    await waitFor(() => expect(m.calls.some((c) => c.url.includes('status=failed') && c.url.includes('type=payout.paid'))).toBe(true));
    expect(await screen.findByText('No deliveries match these filters.')).toBeInTheDocument();
    expect([...(screen.getByLabelText('Event type') as HTMLSelectElement).options].map((o) => o.value)).toEqual([
      '',
      'payment.succeeded',
      'payment.failed',
      'payment.refunded',
      'payout.paid',
      'payout.failed',
      'webhook.test',
    ]);
  });

  const HOSTILE = '<script>alert(1)</script><img src=x onerror="alert(2)"> https://evil.example/phish';

  it('the eye shows the request and every attempt; the answer of the server is plain text, never markup', async () => {
    const { user } = await open((url) => {
      if (url === `${W}/whk_1/deliveries/dlv_1`)
        return {
          body: detail([
            attempt({ id: 'att_1', attempt: 1, response: { contentType: 'text/html', location: null, body: HOSTILE, truncated: false } }),
            attempt({
              id: 'att_2',
              attempt: 2,
              response: { contentType: 'text/plain', location: null, body: 'x'.repeat(50), truncated: true },
            }),
          ]),
        };
      if (url.startsWith(`${W}/whk_1/deliveries`)) return { body: { data: [delivery()], nextCursor: null } };
      return undefined;
    });
    await user.click(await screen.findByRole('button', { name: 'View request and response' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delivery details' });
    expect(await within(dlg).findByText('Attempt 1')).toBeInTheDocument();
    expect(within(dlg).getByText('Attempt 2')).toBeInTheDocument();
    expect(within(dlg).getAllByText('Failed').length).toBeGreaterThan(0);
    expect(within(dlg).getAllByText(/HTTP 500 · Your endpoint answered with an error/)).toHaveLength(2);
    expect(within(dlg).getAllByText('Answer from your server (shown as plain text)')).toHaveLength(2);
    // request: method + URL, the headers (the signature only as a shape), the JSON body
    expect(within(dlg).getByText('POST')).toBeInTheDocument();
    expect(within(dlg).getByLabelText('Request headers')).toHaveTextContent('Cash.ew-Signature');
    expect(within(dlg).getByLabelText('Request headers')).toHaveTextContent('t=<timestamp>,v1=<signature>');
    expect(JSON.parse(within(dlg).getByLabelText('Event payload JSON').textContent!)).toEqual({
      id: 'evt_aaaaaaaaaaaaaaaaaaaaaa',
      type: 'payment.succeeded',
    });
    // the hostile body is TEXT: shown literally, no element was created from it, nothing turned into a link
    const body = within(dlg).getByLabelText('Response body of attempt 1');
    expect(body.textContent).toBe(HOSTILE);
    expect(dlg.querySelector('script')).toBeNull();
    expect(dlg.querySelector('img')).toBeNull();
    expect(body.querySelector('*')).toBeNull();
    expect(within(dlg).queryByRole('link', { name: /evil/ })).not.toBeInTheDocument();
    // truncated
    expect(within(dlg).getByText('(truncated)')).toBeInTheDocument();
  });

  it('says plainly when the server did not answer, sent no body, sent something that is not text, or redirected', async () => {
    const { user } = await open((url) => {
      if (url === `${W}/whk_1/deliveries/dlv_1`)
        return {
          body: detail(
            [
              attempt({ id: 'a1', attempt: 1, responseStatus: null, durationMs: 10_000, error: 'timeout', response: null }),
              attempt({
                id: 'a2',
                attempt: 2,
                responseStatus: 204,
                error: null,
                response: { contentType: null, location: null, body: null, truncated: false },
              }),
              attempt({
                id: 'a3',
                attempt: 3,
                responseStatus: 200,
                error: null,
                response: { contentType: 'application/pdf', location: null, body: null, truncated: false },
              }),
              attempt({
                id: 'a4',
                attempt: 4,
                responseStatus: 302,
                error: 'redirect_not_followed',
                response: { contentType: 'text/html', location: 'https://hooks.example.com/new', body: null, truncated: false },
              }),
              attempt({ id: 'a5', attempt: 5, responseStatus: null, error: 'endpoint_disabled', durationMs: 0, response: null }),
            ],
            { attempt: 5, maxAttempts: 5 },
          ),
        };
      if (url.startsWith(`${W}/whk_1/deliveries`)) return { body: { data: [delivery()], nextCursor: null } };
      return undefined;
    });
    await user.click(await screen.findByRole('button', { name: 'View request and response' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delivery details' });
    await within(dlg).findByText('Attempt 1');
    expect(within(dlg).getByText('Timed out')).toBeInTheDocument();
    expect(within(dlg).getByText('Your server did not answer.')).toBeInTheDocument();
    expect(within(dlg).getAllByText('No response body.')).toHaveLength(2); // the 204 and the redirect
    expect(within(dlg).getByText('The response was not text.')).toBeInTheDocument();
    expect(within(dlg).getByText('https://hooks.example.com/new')).toBeInTheDocument(); // Location of the redirect
    expect(within(dlg).getByText('No request was sent.')).toBeInTheDocument();
    expect(within(dlg).getAllByText('Succeeded')).toHaveLength(2); // the 204 and the 200
  });

  it('a delivery still waiting shows when the next attempt is due and the attempts so far', async () => {
    const next = new Date(Date.now() + 5 * 60_000).toISOString();
    const { user } = await open((url) => {
      if (url === `${W}/whk_1/deliveries/dlv_1`)
        return { body: detail([attempt()], { status: 'scheduled', attempt: 1, nextAttemptAt: next }) };
      if (url.startsWith(`${W}/whk_1/deliveries`))
        return { body: { data: [delivery({ status: 'scheduled', attempt: 1, nextAttemptAt: next })], nextCursor: null } };
      return undefined;
    });
    await user.click(await screen.findByRole('button', { name: 'View request and response' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delivery details' });
    expect(await within(dlg).findByText(/Next attempt in [45] minutes/)).toBeInTheDocument();
    expect(within(dlg).getByText('Attempt 1')).toBeInTheDocument();
    expect(within(dlg).getByText(/Retrying/)).toBeInTheDocument();
  });
});
