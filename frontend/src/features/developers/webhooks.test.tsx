import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebhookDeliveryDto, WebhookDto } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../test/helpers';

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
  events: ['payment.succeeded', 'payout.paid'],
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
  status: 'delivered',
  attempt: 1,
  maxAttempts: 8,
  nextAttemptAt: null,
  responseStatus: 200,
  durationMs: 134,
  error: null,
  createdAt: '2026-11-01T10:00:00.000Z',
  lastAttemptAt: '2026-11-01T10:00:01.000Z',
  deliveredAt: '2026-11-01T10:00:01.000Z',
  ...over,
});
const eventPayload = {
  id: 'evt_aaaaaaaaaaaaaaaaaaaaaa',
  object: 'event',
  type: 'payment.succeeded',
  apiVersion: '2026-11-01',
  mode: 'test',
  createdAt: '2026-11-01T10:00:00.000Z',
  data: { object: { id: 'pay_1', object: 'payment_session', status: 'succeeded' } },
};

describe('webhooks panel', () => {
  it('lists the endpoints of the header mode with status, event chips and the last delivery', async () => {
    const m = mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith(W))
        return {
          body: {
            data: [
              hook({
                lastDelivery: { status: 'delivered', eventType: 'payment.succeeded', responseStatus: 200, at: '2026-11-01T10:00:01.000Z' },
              }),
              hook({ id: 'whk_2', url: 'https://off.example.com/h', enabled: false }),
            ],
          },
        };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    const list = await screen.findByRole('list', { name: 'Test webhook endpoints' });
    expect(m.calls.some((c) => c.url === `${W}?mode=test`)).toBe(true);
    const rows = within(list).getAllByTestId('webhook-endpoint');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Active')).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('list', { name: 'Subscribed events' }).children).toHaveLength(2);
    expect(within(rows[0]!).getByText(/Last delivery: delivered · HTTP 200/)).toBeInTheDocument();
    expect(within(rows[1]!).getAllByText('Disabled')).toHaveLength(2); // the status badge and the switch label
    expect(within(rows[1]!).getByRole('switch', { name: /Disabled/ })).not.toBeChecked();
    expect(within(rows[1]!).getByText('No deliveries yet')).toBeInTheDocument();
  });

  it('follows the header mode: live endpoints are requested in Live mode', async () => {
    localStorage.setItem('cw.mode', 'live');
    const m = mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url.startsWith(W)) return { body: { data: [hook({ mode: 'live' })] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    expect(await screen.findByRole('list', { name: 'Live webhook endpoints' })).toBeInTheDocument();
    expect(m.calls.some((c) => c.url === `${W}?mode=live`)).toBe(true);
  });

  it('shows empty and error states', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith(W)) return { body: { data: [] } };
      return undefined;
    });
    const a = renderApp('/developers?tab=webhooks');
    expect(await screen.findByText('No Test webhook endpoints')).toBeInTheDocument();
    a.unmount();
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith(W)) return { status: 500, body: { error: { code: 'internal_error', message: 'Boom.' } } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    expect(await screen.findByText('We couldn’t load your endpoints')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('"Events to send" is ONE wrapping group of real checkboxes inside a fieldset, with a visible checked state', async () => {
    const user = userEvent.setup();
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith(W)) return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click((await screen.findAllByRole('button', { name: 'Add endpoint' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    const group = within(dlg).getByRole('group', { name: 'Events to send' });
    expect(group.tagName).toBe('FIELDSET');
    const boxes = within(group).getAllByRole('checkbox');
    expect(boxes.map((b) => b.closest('label')?.textContent)).toEqual([
      'payment.succeeded',
      'payment.failed',
      'payment.refunded',
      'payout.paid',
      'payout.failed',
    ]);
    // all chips live in a single flow container (flex-wrap in CSS), never one block per line
    const flows = new Set(boxes.map((b) => b.closest('.chip-flow')));
    expect(flows.size).toBe(1);
    expect(boxes.every((b) => (b as HTMLInputElement).checked)).toBe(true);
    await user.click(boxes[1]!);
    expect((boxes[1] as HTMLInputElement).checked).toBe(false);
    await user.click(within(group).getByRole('button', { name: 'Select all' }));
    expect(boxes.every((b) => (b as HTMLInputElement).checked)).toBe(true);
    await user.click(within(group).getByRole('button', { name: 'Clear all' }));
    expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    await user.type(within(dlg).getByLabelText('Endpoint URL'), 'https://hooks.example.com/x');
    await user.click(within(dlg).getByRole('button', { name: 'Add endpoint' }));
    expect(await within(dlg).findByText('Select at least one event')).toBeInTheDocument();
    // keyboard: chips are focusable and toggle with Space
    boxes[0]!.focus();
    await user.keyboard(' ');
    expect((boxes[0] as HTMLInputElement).checked).toBe(true);
  });

  it('creates an endpoint in the header mode and shows the signing secret exactly once', async () => {
    const user = userEvent.setup();
    const secret = 'cwhs_SUPERSECRETSIGNINGVALUE0123456789abcdefg';
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === W && init.method === 'POST') return { status: 201, body: { webhook: hook(), signingSecret: secret } };
      if (url.startsWith(W)) return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click((await screen.findAllByRole('button', { name: 'Add endpoint' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    expect(within(dlg).queryByRole('radio')).not.toBeInTheDocument(); // no mode picker
    await user.type(within(dlg).getByLabelText('Endpoint URL'), 'https://hooks.example.com/cashew');
    await user.click(within(dlg).getByRole('button', { name: 'Add endpoint' }));
    const shown = await screen.findByRole('dialog', { name: 'Your signing secret' });
    expect(within(shown).getByText(secret)).toBeInTheDocument();
    expect(within(shown).getByText('Copy your signing secret now — you won’t see it again')).toBeInTheDocument();
    expect(m.calls.find((c) => c.method === 'POST' && c.url === W)!.body).toEqual({
      url: 'https://hooks.example.com/cashew',
      events: ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'],
      mode: 'test',
    });
    await user.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText(secret)).not.toBeInTheDocument());
    expect(document.body.textContent).not.toContain(secret);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(secret);
  });

  it('rolls the secret: confirm, step-up password, then the new secret is shown once', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const next = 'cwhs_NEWSECRETVALUEZZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/auth/reauth') return { body: { ok: true } };
      if (url === `${W}/whk_1/rotate-secret` && init.method === 'POST') {
        attempts += 1;
        return attempts === 1
          ? { status: 403, body: { error: { code: 'recent_auth_required', message: 'Confirm your password.' } } }
          : {
              body: {
                webhook: hook({ previousSecretExpiresAt: '2026-11-13T10:00:00.000Z' }),
                signingSecret: next,
                previousSecretExpiresAt: '2026-11-13T10:00:00.000Z',
              },
            };
      }
      if (url.startsWith(W)) return { body: { data: [hook()] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: /Roll signing secret of hooks\.example\.com/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Roll the signing secret?' });
    expect(within(confirm).getByText(/keeps working for 24 hours/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Roll secret' }));
    const re = await screen.findByRole('dialog', { name: 'Confirm your password' });
    await user.type(within(re).getByLabelText('Password'), 'correct horse battery');
    await user.click(within(re).getByRole('button', { name: 'Confirm' }));
    const shown = await screen.findByRole('dialog', { name: 'Your new signing secret' });
    expect(within(shown).getByText(next)).toBeInTheDocument();
    expect(within(shown).getByText(/previous secret keeps signing until/)).toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(m.calls.filter((c) => c.url.endsWith('/rotate-secret'))).toHaveLength(2);
    await user.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText(next)).not.toBeInTheDocument());
    expect(document.body.textContent).not.toContain(next);
  });

  it('enables, disables and deletes (with confirmation); an auto-disabled endpoint explains itself and can be re-enabled', async () => {
    const user = userEvent.setup();
    let enabled = false;
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === `${W}/whk_1` && init.method === 'PATCH') {
        enabled = (JSON.parse(init.body as string) as { enabled: boolean }).enabled;
        return { body: hook({ enabled }) };
      }
      if (url === `${W}/whk_1` && init.method === 'DELETE') return { body: { ok: true } };
      if (url.startsWith(W))
        return { body: { data: [hook({ enabled, disabledReason: enabled ? null : 'consecutive_failures', consecutiveFailures: 20 })] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    expect(await screen.findByText('Disabled after repeated failures')).toBeInTheDocument();
    expect(screen.getByText(/20 deliveries in a row failed/)).toBeInTheDocument();
    expect(screen.getByText('Disabled (failing)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Re-enable' }));
    await waitFor(() => expect(screen.getByText('Active')).toBeInTheDocument());
    expect(m.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ enabled: true });
    expect(screen.queryByText('Disabled after repeated failures')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete endpoint hooks\.example\.com/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete this endpoint?' });
    expect(m.calls.some((c) => c.method === 'DELETE')).toBe(false); // nothing happens until confirmed
    await user.click(within(dlg).getByRole('button', { name: 'Delete endpoint' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'DELETE' && c.url === `${W}/whk_1`)).toBe(true));
  });

  it('sends a test event and shows the result right away (the banner and the answer of the server)', async () => {
    const user = userEvent.setup();
    let status = 200;
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === `${W}/whk_1/test` && init.method === 'POST')
        return {
          body: {
            delivery: delivery({
              eventType: 'webhook.test',
              maxAttempts: 1,
              status: status === 200 ? 'delivered' : 'failed',
              responseStatus: status,
              error: status === 200 ? null : 'http_error',
            }),
          },
        };
      if (url.startsWith(`${W}/whk_1/deliveries/dlv_1`))
        return {
          body: {
            delivery: delivery({ eventType: 'webhook.test', maxAttempts: 1 }),
            request: { method: 'POST', url: 'https://hooks.example.com/cashew', headers: {}, body: { type: 'webhook.test' } },
            attempts: [],
          },
        };
      if (url.startsWith(W)) return { body: { data: [hook()] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: /Send test event to hooks\.example\.com/ }));
    const chooser = await screen.findByRole('dialog', { name: 'Send a test event' });
    await user.click(within(chooser).getByRole('button', { name: 'Send test event' }));
    expect(await screen.findByText('Test event delivered')).toBeInTheDocument();
    expect(screen.getByText(/HTTP 200 · 134 ms/)).toBeInTheDocument();
    expect(await screen.findByRole('dialog', { name: 'Delivery details' })).toBeInTheDocument(); // the answer, at once
    await user.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    status = 500;
    await user.click(screen.getByRole('button', { name: /Send test event to hooks\.example\.com/ }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Send a test event' })).getByRole('button', { name: 'Send test event' }),
    );
    expect(await screen.findByText('Test event failed')).toBeInTheDocument();
    expect(screen.getByText(/HTTP 500/)).toBeInTheDocument();
  });

  it('shows the delivery log with status, HTTP code, attempt and next retry; the eye shows the payload; resends', async () => {
    const user = userEvent.setup();
    const next = new Date(Date.now() + 5 * 60_000).toISOString();
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === `${W}/whk_1/deliveries/dlv_2/resend` && init.method === 'POST') return { body: { delivery: delivery({ id: 'dlv_3' }) } };
      if (url === `${W}/whk_1/deliveries/dlv_2`)
        return {
          body: {
            delivery: delivery({
              id: 'dlv_2',
              eventId: 'evt_bbbbbbbbbbbbbbbbbbbbbb',
              status: 'scheduled',
              attempt: 2,
              nextAttemptAt: next,
            }),
            request: {
              method: 'POST',
              url: 'https://hooks.example.com/cashew',
              headers: { 'Content-Type': 'application/json' },
              body: eventPayload,
            },
            attempts: [],
          },
        };
      if (url.startsWith(`${W}/whk_1/deliveries`))
        return {
          body: {
            data: [
              delivery({
                id: 'dlv_2',
                eventId: 'evt_bbbbbbbbbbbbbbbbbbbbbb',
                status: 'scheduled',
                attempt: 2,
                responseStatus: 500,
                error: 'http_error',
                nextAttemptAt: next,
                deliveredAt: null,
              }),
              delivery({ id: 'dlv_1' }),
              delivery({
                id: 'dlv_0',
                eventId: 'evt_cccccccccccccccccccccc',
                status: 'failed',
                attempt: 8,
                responseStatus: null,
                error: 'timeout',
                deliveredAt: null,
              }),
            ],
            nextCursor: null,
          },
        };
      if (url.startsWith(W)) return { body: { data: [hook()] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: 'Delivery log' }));
    const region = await screen.findByRole('group', { name: /Recent deliveries for/ });
    const items = await within(region).findAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(within(items[0]!).getByText('Retrying')).toBeInTheDocument();
    expect(within(items[0]!).getByText('HTTP 500')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Attempt 2 of 8')).toBeInTheDocument();
    expect(within(items[0]!).getByText(/Next attempt in 5 minutes/)).toBeInTheDocument();
    expect(within(items[1]!).getByText('Delivered')).toBeInTheDocument();
    expect(within(items[1]!).getByText('134 ms')).toBeInTheDocument();
    expect(within(items[2]!).getByText('Failed')).toBeInTheDocument();
    expect(within(items[2]!).getByText('Timed out')).toBeInTheDocument();

    await user.click(within(items[0]!).getByRole('button', { name: 'View request and response' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delivery details' });
    const json = await within(dlg).findByLabelText('Event payload JSON');
    expect(JSON.parse(json.textContent!)).toEqual(eventPayload); // pretty-printed, verbatim
    expect(json.textContent).toContain('\n  "type": "payment.succeeded"');
    expect(within(dlg).getByRole('button', { name: 'Copy payload' })).toBeInTheDocument();
    await user.click(within(dlg).getAllByRole('button', { name: 'Close' }).at(-1)!);

    await user.click(within(items[0]!).getByRole('button', { name: /Resend payment\.succeeded/ }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'POST' && c.url.endsWith('/dlv_2/resend'))).toBe(true));
  });

  it('resend is unavailable on a disabled endpoint; empty deliveries and load errors are explained', async () => {
    const user = userEvent.setup();
    let fail = true;
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith(`${W}/whk_1/deliveries`))
        return fail
          ? { status: 500, body: { error: { code: 'internal_error', message: 'Boom.' } } }
          : { body: { data: [delivery()], nextCursor: null } };
      if (url.startsWith(W)) return { body: { data: [hook({ enabled: false })] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click(await screen.findByRole('button', { name: 'Delivery log' }));
    expect(await screen.findByText('We couldn’t load the deliveries')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const resend = await screen.findByRole('button', { name: /Resend payment\.succeeded/ });
    expect(resend).toBeDisabled();
  });
});
