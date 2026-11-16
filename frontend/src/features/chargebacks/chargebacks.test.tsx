import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargebackDto, ChargebackEventDto, ChargebackSummaryDto } from '@cashew/shared';
import { memberSession, mockApi, renderApp, session } from '../../test/helpers';

/** The merchant's Chargebacks: the list, the filters, the answer, who may do what, the test simulation and the reminder. */
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const ID = 'cbk_aaaaaaaaaaaaaaaaaaaaaa';
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
export const chargeback = (over: Partial<ChargebackDto> = {}): ChargebackDto => ({
  id: ID,
  mode: 'test',
  status: 'needs_response',
  overdue: false,
  reason: 'fraudulent',
  amount: 4_000,
  currency: 'USD',
  source: 'provider',
  openedAt: '2026-11-10T10:00:00.000Z',
  respondBy: days(5),
  resolvedAt: null,
  payment: {
    id: 'pay_1',
    amount: 10_000,
    currency: 'USD',
    method: 'card',
    cardBrand: 'visa',
    customerEmail: 'sam@example.com',
    description: 'Coffee',
    createdAt: '2026-11-09T09:00:00.000Z',
  },
  response: null,
  ...over,
});
const events: ChargebackEventDto[] = [
  {
    id: 'cbe_1',
    at: '2026-11-10T10:00:00.000Z',
    type: 'opened',
    actor: 'system',
    data: { reason: 'fraudulent', source: 'provider', amount: 4000 },
  },
  { id: 'cbe_2', at: '2026-11-10T10:00:00.000Z', type: 'funds_debited', actor: 'system', data: { amount: 4000, currency: 'USD' } },
];
const summary = (over: Partial<ChargebackSummaryDto> = {}): ChargebackSummaryDto => ({
  needsResponse: 2,
  overdue: 0,
  nextRespondBy: days(3),
  underReview: 1,
  won: 4,
  lost: 3,
  total: 10,
  ...over,
});

interface Setup {
  rows?: ChargebackDto[];
  detail?: ChargebackDto;
  summary?: ChargebackSummaryDto;
  who?: ReturnType<typeof session>;
  respond?: (body: unknown) => { status?: number; body?: unknown };
  payment?: Record<string, unknown>;
}
function serve(o: Setup = {}) {
  const rows = o.rows ?? [chargeback()];
  const detail = o.detail ?? rows[0] ?? chargeback();
  return mockApi((url, init) => {
    const path = url.split('?')[0]!;
    if (path === '/api/auth/session') return { body: o.who ?? session() };
    if (path === '/api/chargebacks/summary') return { body: o.summary ?? summary() };
    if (path === '/api/chargebacks') return { body: { data: rows, nextCursor: null } };
    if (path === `/api/chargebacks/${detail.id}/respond` && init.method === 'POST') {
      const r = o.respond?.(JSON.parse(String(init.body)));
      return r ?? { body: { chargeback: { ...detail, status: 'under_review' }, events } };
    }
    if (path === `/api/chargebacks/${detail.id}`) return { body: { chargeback: detail, events } };
    if (path === '/api/payments/pay_1/simulate-chargeback' && init.method === 'POST')
      return { status: 201, body: { chargeback: chargeback({ id: 'cbk_bbbbbbbbbbbbbbbbbbbbbb', source: 'simulation' }), events } };
    if (path === '/api/payments/pay_1')
      return {
        body: o.payment ?? {
          id: 'pay_1',
          mode: 'test',
          amount: 10_000,
          currency: 'USD',
          fee: 320,
          net: 9_680,
          status: 'succeeded',
          method: 'card',
          cardBrand: 'visa',
          description: 'Coffee',
          customerEmail: 'sam@example.com',
          failureCode: null,
          createdAt: '2026-11-09T09:00:00.000Z',
        },
      };
    if (path === '/api/chargebacks/cbk_bbbbbbbbbbbbbbbbbbbbbb')
      return { body: { chargeback: chargeback({ id: 'cbk_bbbbbbbbbbbbbbbbbbbbbb', source: 'simulation' }), events } };
    return url.startsWith('/api/') ? { body: { data: [], nextCursor: null, totals: [], series: [] } } : undefined;
  });
}
const listCalls = (api: ReturnType<typeof mockApi>) =>
  api.calls.filter((c) => c.url.startsWith('/api/chargebacks?')).map((c) => new URL(c.url, 'http://x').searchParams);

describe('the Chargebacks page', () => {
  it('lists the chargebacks with the customer, the amount, the reason, the status and the deadline, and the summary strip', async () => {
    const api = serve({
      rows: [
        chargeback(),
        chargeback({ id: 'cbk_cccccccccccccccccccccc', status: 'under_review', respondBy: days(-1), reason: 'duplicate', amount: 900 }),
      ],
    });
    renderApp('/chargebacks');
    const table = await screen.findByRole('table', { name: 'Chargebacks' });
    expect((await within(table).findAllByText('sam@example.com')).length).toBeGreaterThan(0); // the table first shows its loading rows
    expect(within(table).getByText('Fraudulent')).toBeInTheDocument();
    expect(within(table).getByText('Duplicate charge')).toBeInTheDocument();
    expect(within(table).getByText('Needs your response')).toBeInTheDocument();
    expect(within(table).getByText('Under review')).toBeInTheDocument();
    expect(within(table).getAllByRole('link', { name: 'View payment' })[0]).toHaveAttribute('href', '/payments?payment=pay_1');
    const strip = screen.getByRole('region', { name: 'Chargeback summary' });
    expect(within(strip).getByRole('button', { name: /Needs your response/ })).toHaveTextContent('2');
    expect(within(strip).getByText('Won').parentElement).toHaveTextContent('4');
    const first = listCalls(api)[0]!;
    expect(first.get('mode')).toBe('test');
    expect(first.get('limit')).toBe('25');
  });

  it('says plainly, without an icon, that there is nothing yet', async () => {
    serve({ rows: [], summary: summary({ needsResponse: 0, nextRespondBy: null, total: 0 }) });
    renderApp('/chargebacks');
    expect(await screen.findByText('No chargebacks yet')).toBeInTheDocument();
    expect(screen.getByText('When a customer disputes a payment it appears here and you will be asked to answer it.')).toBeInTheDocument();
    expect(screen.getByText('Nothing waiting for you')).toBeInTheDocument();
  });

  it('sends the filters of the address to the API: status, reason, currency, the opened days as instants, the amounts in minor units, the search', async () => {
    const api = serve();
    renderApp(
      '/chargebacks?status=under_review&reason=duplicate&currency=EUR&from=2026-11-01&to=2026-11-15&min=12.50&max=100&q=sam%40example.com',
    );
    await screen.findByRole('table', { name: 'Chargebacks' });
    await waitFor(() => expect(listCalls(api).length).toBeGreaterThan(0));
    const q = listCalls(api).at(-1)!;
    expect(Object.fromEntries(q)).toMatchObject({
      mode: 'test',
      status: 'under_review',
      reason: 'duplicate',
      currency: 'EUR',
      minAmount: '1250',
      maxAmount: '10000',
      q: 'sam@example.com',
    });
    expect(Date.parse(q.get('openedFrom')!)).toBe(new Date(2026, 10, 1).getTime()); // the viewer's local first day
    expect(Date.parse(q.get('openedTo')!)).toBe(new Date(2026, 10, 16).getTime()); // the day AFTER the last one: exclusive
    expect(screen.getByRole('searchbox', { name: 'Search chargebacks' })).toHaveValue('sam@example.com');
  });

  it('ignores what is invalid in the address, and the to-do filter replaces the status', async () => {
    const api = serve();
    renderApp('/chargebacks?status=nope&reason=x&currency=GBP&from=2026-02-31&min=abc&needsResponse=true&status=won');
    await screen.findByRole('table', { name: 'Chargebacks' });
    await waitFor(() => expect(listCalls(api).length).toBeGreaterThan(0));
    const q = Object.fromEntries(listCalls(api).at(-1)!);
    expect(q).toMatchObject({ needsResponse: 'true' });
    for (const k of ['status', 'reason', 'currency', 'openedFrom', 'minAmount']) expect(q).not.toHaveProperty(k);
  });

  it('the first tile of the summary is the to-do list: it filters, and a second click clears it', async () => {
    const user = userEvent.setup();
    const api = serve();
    const { router } = renderApp('/chargebacks');
    const tile = await screen.findByRole('button', { name: /Needs your response/ });
    await user.click(tile);
    await waitFor(() => expect(router.state.location.search).toContain('needsResponse=true'));
    await waitFor(() => expect(listCalls(api).at(-1)!.get('needsResponse')).toBe('true'));
    expect(screen.getByRole('checkbox', { name: 'Needs response only' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /Needs your response/ }));
    await waitFor(() => expect(router.state.location.search).not.toContain('needsResponse'));
  });

  it('refuses a range whose minimum is above its maximum without calling the API', async () => {
    const user = userEvent.setup();
    const api = serve();
    renderApp('/chargebacks');
    await screen.findByRole('table', { name: 'Chargebacks' });
    const before = listCalls(api).length;
    await user.type(screen.getByLabelText('Minimum amount'), '50');
    await user.type(screen.getByLabelText('Maximum amount'), '10');
    expect(await screen.findByText('The minimum must not be above the maximum')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 700));
    expect(listCalls(api).length).toBe(before);
  });
});

describe('a chargeback in detail, and the answer', () => {
  it('shows the facts, the payment, the explanation of the money and the history as sentences', async () => {
    serve();
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(dialog).findByText('The cardholder says they did not make or authorise this payment.')).toBeInTheDocument();
    expect(within(dialog).getByText(/The disputed amount was taken from your balance when the chargeback opened/)).toBeInTheDocument();
    expect(within(dialog).getByText('The cardholder’s bank opened a chargeback: Fraudulent.')).toBeInTheDocument();
    expect(within(dialog).getByText('$40.00 was taken from your balance.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'pay_1' })).toHaveAttribute('href', '/payments?payment=pay_1');
    expect(within(dialog).getByText('Reported by the payment provider')).toBeInTheDocument();
  });

  it('contesting needs a real explanation; a good one is sent as { kind, text } and confirmed', async () => {
    const user = userEvent.setup();
    const api = serve();
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    const box = await within(dialog).findByLabelText('Explanation');
    expect(within(dialog).getByText('What helps a contest')).toBeInTheDocument();
    await user.type(box, 'too short');
    await user.click(within(dialog).getByRole('button', { name: 'Send answer' }));
    expect(await within(dialog).findByText('Explain why this chargeback should be reversed (at least 20 characters)')).toBeInTheDocument();
    expect(api.calls.some((c) => c.url.endsWith('/respond'))).toBe(false);
    const text = 'The customer received the goods on 3 March; tracking number 123.';
    await user.clear(box);
    await user.type(box, text);
    expect(within(dialog).getByText(`${text.length} characters. At least 20, at most 4000.`)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Send answer' }));
    await waitFor(() => expect(api.calls.find((c) => c.url.endsWith('/respond'))?.body).toEqual({ kind: 'contest', text }));
    expect(await screen.findByText('Your answer was sent')).toBeInTheDocument();
  });

  it('accepting asks for a confirmation that says the amount stays debited, then sends { kind: "accept" } with no text', async () => {
    const user = userEvent.setup();
    const api = serve();
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    await user.click(await within(dialog).findByRole('radio', { name: /Accept this chargeback/ }));
    expect(within(dialog).queryByText('What helps a contest')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Accept chargeback' }));
    const confirm = await screen.findByRole('dialog', { name: 'Accept this chargeback?' });
    expect(confirm).toHaveTextContent('The $40.00 stays debited from your balance.');
    expect(api.calls.some((c) => c.url.endsWith('/respond'))).toBe(false);
    await user.click(within(confirm).getByRole('button', { name: 'Accept chargeback' }));
    await waitFor(() => expect(api.calls.find((c) => c.url.endsWith('/respond'))?.body).toEqual({ kind: 'accept', text: '' }));
  });

  it("shows the server's refusal (closed in the meantime) instead of pretending it worked", async () => {
    const user = userEvent.setup();
    serve({
      respond: () => ({
        status: 409,
        body: { error: { code: 'conflict', message: 'This chargeback is closed: it can no longer be answered.' } },
      }),
    });
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    await user.type(await within(dialog).findByLabelText('Explanation'), 'We shipped it and have the signed delivery receipt.');
    await user.click(within(dialog).getByRole('button', { name: 'Send answer' }));
    expect(await within(dialog).findByText('Your answer was not sent')).toBeInTheDocument();
    expect(within(dialog).getByText('This chargeback is closed: it can no longer be answered.')).toBeInTheDocument();
  });

  it('shows the submitted answer as PLAIN TEXT (a script or an image tag stays text), who and when, and lets it be updated until decided', async () => {
    const user = userEvent.setup();
    const hostile = '<script>alert(1)</script>\n<img src=x onerror=alert(2)>\nLine three';
    serve({
      detail: chargeback({
        status: 'under_review',
        response: { kind: 'contest', text: hostile, respondedAt: '2026-11-11T12:00:00.000Z', respondedBy: 'Rita Almeida' },
      }),
    });
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    const text = await within(dialog).findByText(/Line three/);
    expect(text.textContent).toBe(hostile);
    expect(text.querySelector('script, img')).toBeNull();
    expect(dialog.querySelector('script')).toBeNull();
    expect(dialog.querySelector('img[src="x"]')).toBeNull();
    expect(within(dialog).getByText('Contested')).toBeInTheDocument();
    expect(within(dialog).getByText(/Rita Almeida on/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Update your answer' }));
    expect((await within(dialog).findByLabelText('Explanation')) as HTMLTextAreaElement).toHaveValue(hostile);
  });

  it('says when the deadline passed (the answer is still taken), and a decided chargeback has the outcome and no form', async () => {
    serve({ detail: chargeback({ overdue: true, respondBy: days(-2) }) });
    const first = renderApp(`/chargebacks?id=${ID}`);
    const d1 = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(d1).findByText('The deadline passed')).toBeInTheDocument();
    expect(within(d1).getByText('You can still answer; late answers are marked as late.')).toBeInTheDocument();
    first.unmount();
    vi.unstubAllGlobals();
    serve({
      detail: chargeback({
        status: 'won',
        resolvedAt: '2026-11-12T10:00:00.000Z',
        response: { kind: 'contest', text: 'Proof attached.', respondedAt: '2026-11-11T12:00:00.000Z', respondedBy: 'Sam' },
      }),
    });
    renderApp(`/chargebacks?id=${ID}`);
    const d2 = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(d2).findByText('Decided in your favour. The amount is back in your balance.')).toBeInTheDocument();
    expect(within(d2).queryByLabelText('Explanation')).not.toBeInTheDocument();
    expect(within(d2).queryByRole('button', { name: 'Update your answer' })).not.toBeInTheDocument();
  });
});

describe('who may do what', () => {
  it('a member who may only READ sees everything but no form, and is told who can answer', async () => {
    serve({ who: memberSession(['chargebacks:read']) });
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(dialog).findByText(/Ask the account owner for access to answer chargebacks/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Explanation')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Send answer' })).not.toBeInTheDocument();
  });

  it('a member who may answer gets the form', async () => {
    serve({ who: memberSession(['chargebacks:respond']) });
    renderApp(`/chargebacks?id=${ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(dialog).findByLabelText('Explanation')).toBeInTheDocument();
  });

  it('without the permission the page is a plain "no access" and the menu has no entry; nothing is requested', async () => {
    const api = serve({ who: memberSession(['payments:read']) });
    renderApp('/chargebacks');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Chargebacks' })).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.url.startsWith('/api/chargebacks'))).toBe(false);
  });

  it('the menu entry is right after Payments for those who may read', async () => {
    serve();
    renderApp('/chargebacks');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const links = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(links.indexOf('Chargebacks')).toBe(links.indexOf('Payments') + 1);
  });
});

describe('simulating a chargeback (test mode)', () => {
  it('is offered on a succeeded TEST payment to someone who may answer, creates it and opens it', async () => {
    const user = userEvent.setup();
    const api = serve();
    renderApp('/payments?payment=pay_1');
    await user.click(await screen.findByRole('button', { name: 'Simulate a chargeback' }));
    const dialog = await screen.findByRole('dialog', { name: 'Simulate a chargeback' });
    expect(dialog).toHaveTextContent(
      'Test mode only. Creates a chargeback on this test payment so you can try answering it: nothing is real.',
    );
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'product_not_received');
    await user.type(within(dialog).getByLabelText('Amount (optional)'), '12.5');
    await user.click(within(dialog).getByRole('button', { name: 'Create test chargeback' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.url.endsWith('/simulate-chargeback'))?.body).toEqual({ reason: 'product_not_received', amount: 1250 }),
    );
    expect(await screen.findByRole('dialog', { name: 'Chargeback' })).toBeInTheDocument(); // it lands on the new chargeback
  });

  it('refuses an amount above the payment before calling the API', async () => {
    const user = userEvent.setup();
    const api = serve();
    renderApp('/payments?payment=pay_1');
    await user.click(await screen.findByRole('button', { name: 'Simulate a chargeback' }));
    const dialog = await screen.findByRole('dialog', { name: 'Simulate a chargeback' });
    await user.type(within(dialog).getByLabelText('Amount (optional)'), '100.01');
    await user.click(within(dialog).getByRole('button', { name: 'Create test chargeback' }));
    expect(await within(dialog).findByText('The amount cannot be more than the payment ($100.00)')).toBeInTheDocument();
    expect(api.calls.some((c) => c.url.endsWith('/simulate-chargeback'))).toBe(false);
  });

  it('is not offered on a live payment, a failed payment, or to someone who may not answer', async () => {
    const base = {
      id: 'pay_1',
      amount: 10_000,
      currency: 'USD',
      fee: 0,
      net: 0,
      method: 'card',
      cardBrand: 'visa',
      description: 'x',
      customerEmail: 'a@b.co',
      failureCode: null,
      createdAt: '2026-11-09T09:00:00.000Z',
    };
    for (const [payment, who] of [
      [{ ...base, mode: 'live', status: 'succeeded' }, session()],
      [{ ...base, mode: 'test', status: 'failed' }, session()],
      [{ ...base, mode: 'test', status: 'succeeded' }, memberSession(['payments:read', 'chargebacks:read'])],
    ] as const) {
      serve({ payment, who });
      const view = renderApp('/payments?payment=pay_1');
      await screen.findByText('Payment details');
      await screen.findByText('pay_1');
      expect(screen.queryByRole('button', { name: 'Simulate a chargeback' })).not.toBeInTheDocument();
      view.unmount();
      vi.unstubAllGlobals();
    }
  });
});

describe('the reminder on every page', () => {
  it('appears while chargebacks wait for an answer, with the nearest deadline and a way to answer', async () => {
    serve({ summary: summary({ needsResponse: 3, overdue: 0 }) });
    renderApp('/settings');
    expect(await screen.findByText('3 chargebacks need your response')).toBeInTheDocument();
    expect(screen.getByText(/The nearest deadline is/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Answer now' })).toHaveAttribute('href', '/chargebacks?needsResponse=true');
  });

  it('is firmer when some are past their deadline, and singular for one', async () => {
    serve({ summary: summary({ needsResponse: 1, overdue: 1 }) });
    renderApp('/settings');
    expect(await screen.findByText('1 chargeback needs your response')).toBeInTheDocument();
    expect(screen.getByText('1 is past its deadline. You can still answer it; late answers are marked as late.')).toBeInTheDocument();
  });

  it('is silent when nothing is waiting', async () => {
    const api = serve({ summary: summary({ needsResponse: 0, nextRespondBy: null }) });
    renderApp('/settings');
    await screen.findByRole('link', { name: 'Payments' });
    await waitFor(() => expect(api.calls.some((c) => c.url.startsWith('/api/chargebacks/summary'))).toBe(true));
    expect(screen.queryByText(/chargebacks? needs? your response/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Answer now' })).not.toBeInTheDocument();
  });

  it('makes no request at all for someone who may not read chargebacks', async () => {
    const api = serve({ who: memberSession(['payments:read']) });
    renderApp('/settings');
    await screen.findByRole('link', { name: 'Payments' });
    await new Promise((r) => setTimeout(r, 300));
    expect(api.calls.some((c) => c.url.startsWith('/api/chargebacks'))).toBe(false);
  });
});
