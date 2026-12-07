import { useState } from 'react';
import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_PERMISSIONS, type StaffPermission } from '@cashew/shared';
import { renderApp } from '../../test/helpers';
import {
  apiError,
  inFuture,
  merchant,
  merchantFees,
  mockStaffApi,
  ok,
  page,
  payoutAccount,
  staffSession,
  type Routes,
} from '../../test/admin';
import { PermissionPicker } from './PermissionPicker';
import { RATE_HIGH_BPS, RATE_WARN_BPS, formatRate, rateTone } from './chargebackLabels';

vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const ID = 'cbk_0000000000000001';
const ACCOUNT = 'acct_merchant_0000001';
const READ: StaffPermission[] = ['chargebacks:read', 'merchants:read', 'payments:read'];
const MANAGE: StaffPermission[] = [...READ, 'chargebacks:manage'];

/** A signed-in staff member with exactly these permissions (and an open step-up window unless asked otherwise). */
const as = (perms: readonly StaffPermission[], over: { stepUp?: boolean } = {}): Routes => ({
  'GET /api/admin/auth/session': {
    body: staffSession('admin', { permissions: [...perms], stepUpUntil: over.stepUp === false ? null : inFuture() }),
  },
});
const lastQuery = (calls: Array<{ url: string }>, path: string) => {
  const last = [...calls].reverse().find((c) => c.url.startsWith(path));
  return last ? Object.fromEntries(new URL(last.url, 'http://x').searchParams) : null;
};

const row = (over: Record<string, unknown> = {}) => ({
  id: ID,
  mode: 'live',
  status: 'needs_response',
  overdue: false,
  reason: 'fraudulent',
  amount: 12_500,
  currency: 'USD',
  source: 'provider',
  openedAt: '2026-04-01T10:00:00.000Z',
  respondBy: '2026-04-08T10:00:00.000Z',
  resolvedAt: null,
  payment: {
    id: 'pay_0000000000000001',
    amount: 12_500,
    currency: 'USD',
    method: 'card',
    cardBrand: 'visa',
    customerEmail: 'buyer@example.com',
    description: 'Order 1001',
    createdAt: '2026-03-25T10:00:00.000Z',
  },
  response: null,
  accountId: ACCOUNT,
  merchantName: 'Grace Hopper',
  merchantEmail: 'grace@acme.test',
  registeredBy: null,
  ...over,
});
const list = (items: object[]): Routes => ({ 'GET /api/admin/chargebacks': page(items) });

const detail = (over: { chargeback?: Record<string, unknown>; signals?: object; events?: object[]; payment?: object } = {}) => ({
  chargeback: row(over.chargeback),
  payment: { ...row().payment, fee: 400, net: 12_100, status: 'succeeded', ...over.payment },
  signals: {
    merchant: {
      kycStatus: 'approved',
      payments90d: 40,
      chargebacks90d: 1,
      rateBps: 250,
      disputed90d: [{ currency: 'USD', amount: 12_500 }],
      openNeedingResponse: 1,
      overdue: 0,
    },
    customer: { payments: 3, chargebacks: 1, merchants: 1 },
    ...over.signals,
  },
  events: over.events ?? [
    {
      id: 'cbe_1',
      at: '2026-04-01T10:00:00.000Z',
      type: 'opened',
      actor: 'system',
      data: { reason: 'fraudulent', source: 'provider', amount: 12_500 },
      visibility: 'merchant',
      by: null,
      note: null,
    },
    {
      id: 'cbe_2',
      at: '2026-04-01T10:00:00.000Z',
      type: 'funds_debited',
      actor: 'system',
      data: { amount: 12_500, currency: 'USD' },
      visibility: 'merchant',
      by: null,
      note: null,
    },
  ],
});
const withDetail = (d = detail()): Routes => ({ [`GET /api/admin/chargebacks/${ID}`]: { body: d } });

describe('the list', () => {
  it('shows who each chargeback belongs to, what the merchant answered and what is overdue; the first request is live, 25 rows', async () => {
    const m = mockStaffApi({
      ...as(READ),
      ...list([
        row(),
        row({
          id: 'cbk_0000000000000002',
          status: 'needs_response',
          overdue: true,
          reason: 'product_not_received',
          source: 'staff',
          payment: { ...row().payment, id: 'pay_0000000000000002', customerEmail: 'late@example.com' },
        }),
        row({
          id: 'cbk_0000000000000003',
          status: 'under_review',
          response: { kind: 'contest', text: 'We delivered it.', respondedAt: '2026-04-02T10:00:00.000Z', respondedBy: 'Grace Hopper' },
        }),
        row({
          id: 'cbk_0000000000000004',
          status: 'won',
          resolvedAt: '2026-04-05T10:00:00.000Z',
          response: { kind: 'accept', text: '', respondedAt: '2026-04-02T10:00:00.000Z', respondedBy: 'Grace Hopper' },
        }),
      ]),
    });
    renderApp('/admin/chargebacks');
    expect(await screen.findByRole('link', { name: `Open chargeback ${ID}` })).toHaveAttribute('href', `/admin/chargebacks/${ID}`);
    expect(screen.getAllByRole('link', { name: 'Open merchant Grace Hopper' })[0]).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(screen.getAllByText('buyer@example.com').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$125.00').length).toBeGreaterThan(0);
    expect(within(screen.getByRole('table')).getByText('Product not received')).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('Overdue')).toBeInTheDocument();
    expect(screen.getAllByText('Not yet').length).toBe(2);
    expect(screen.getByText('Yes · Contested')).toBeInTheDocument();
    expect(screen.getByText('Yes · Accepted')).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('Under review')).toBeInTheDocument();
    expect(screen.getAllByText('Staff').length).toBeGreaterThan(0);
    expect(lastQuery(m.calls, '/api/admin/chargebacks')).toEqual({ mode: 'live', limit: '25' });
    // a person who may only read has no way to register one
    expect(screen.queryByRole('button', { name: 'Register a chargeback' })).not.toBeInTheDocument();
  });

  it('every filter goes into the query, amounts in minor units, dates as the local day, and nothing is sent for an empty filter', async () => {
    const m = mockStaffApi({ ...as(READ), ...list([row()]) });
    renderApp('/admin/chargebacks');
    await screen.findByText('buyer@example.com');
    const select = async (name: string, value: string) => userEvent.selectOptions(screen.getByLabelText(name), value);
    await select('Status', 'under_review');
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/chargebacks')).toMatchObject({ status: 'under_review' }));
    await select('Reason', 'duplicate');
    await select('Source', 'provider');
    await select('Answered', 'false');
    await select('Overdue', 'true');
    await select('Currency', 'EUR');
    await userEvent.type(screen.getByLabelText('Minimum amount'), '25.50');
    await userEvent.type(screen.getByLabelText('Maximum amount'), '1,000');
    await userEvent.type(screen.getByLabelText('Opened from'), '2026-04-01');
    await userEvent.type(screen.getByLabelText('Opened to'), '2026-04-30');
    await userEvent.type(screen.getByLabelText('Merchant account id'), ACCOUNT);
    await userEvent.type(screen.getByLabelText('Search chargebacks'), 'buyer@example.com{Enter}');
    await userEvent.click(screen.getByRole('radio', { name: 'Test' }));
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/chargebacks')).toMatchObject({ mode: 'test', q: 'buyer@example.com' }));
    const q = lastQuery(m.calls, '/api/admin/chargebacks')!;
    expect(q).toMatchObject({
      mode: 'test',
      limit: '25',
      status: 'under_review',
      reason: 'duplicate',
      source: 'provider',
      answered: 'false',
      overdue: 'true',
      currency: 'EUR',
      accountId: ACCOUNT,
      minAmount: '2550',
      maxAmount: '100000',
      q: 'buyer@example.com',
    });
    expect(Date.parse(q.openedFrom!)).toBe(new Date(2026, 3, 1).getTime());
    expect(Date.parse(q.openedTo!)).toBe(new Date(2026, 4, 1).getTime()); // the end day is included
  });

  it('refuses nonsense before it is sent: a bad account id, a maximum below the minimum, an end date before the start', async () => {
    const m = mockStaffApi({ ...as(READ), ...list([]) });
    renderApp('/admin/chargebacks');
    await screen.findByText('No chargebacks yet');
    await userEvent.type(screen.getByLabelText('Merchant account id'), 'nope');
    expect(await screen.findByText('Not a valid account id (acct_…)')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Minimum amount'), '50');
    await userEvent.type(screen.getByLabelText('Maximum amount'), '10');
    expect(await screen.findByText('The maximum is below the minimum')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Opened from'), '2026-04-10');
    await userEvent.type(screen.getByLabelText('Opened to'), '2026-04-01');
    expect(await screen.findByText('The end date is before the start date')).toBeInTheDocument();
    const q = lastQuery(m.calls, '/api/admin/chargebacks')!;
    for (const k of ['accountId', 'minAmount', 'maxAmount', 'openedFrom', 'openedTo']) expect(q, k).not.toHaveProperty(k);
    expect(await screen.findByText('No chargebacks match your filters')).toBeInTheDocument();
  });

  it('opens already filtered to a merchant when the link from the merchant page brings the account id', async () => {
    const m = mockStaffApi({ ...as(READ), ...list([row()]) });
    renderApp(`/admin/chargebacks?accountId=${ACCOUNT}`);
    await screen.findByText('buyer@example.com');
    expect(screen.getByLabelText('Merchant account id')).toHaveValue(ACCOUNT);
    expect(lastQuery(m.calls, '/api/admin/chargebacks')).toMatchObject({ accountId: ACCOUNT });
  });

  it('is empty and says so in plain words', async () => {
    mockStaffApi({ ...as(READ), ...list([]) });
    renderApp('/admin/chargebacks');
    expect(await screen.findByText('No chargebacks yet')).toBeInTheDocument();
  });

  it("the merchant page links to that merchant's chargebacks (for people who may read them)", async () => {
    const m = {
      ...merchant({ kycStatus: 'approved' }),
      kycSubmittedAt: null,
      kycReviewedAt: null,
      kycRejectionReason: null,
      blockedBy: null,
      blockReason: null,
      users: [merchant().owner],
      payoutAccounts: [payoutAccount()],
      live: [],
      recentPayments: [],
      recentActivity: [],
    };
    const routes: Routes = {
      [`GET /api/admin/merchants/${ACCOUNT}`]: { body: m },
      [`GET /api/admin/merchants/${ACCOUNT}/fees`]: { body: merchantFees() },
      'GET /api/admin/fees/preview': {
        body: { amount: 10_000, fee: 320, net: 9_680, percentBps: 290, fixedAmount: 30, source: 'default', ruleId: 'fee_default_usd' },
      },
    };
    mockStaffApi({ ...as(READ), ...routes });
    renderApp(`/admin/merchants/${ACCOUNT}`);
    await screen.findByRole('heading', { name: 'Grace Hopper' });
    const hrefs = screen.getAllByRole('link', { name: 'Chargebacks' }).map((l) => l.getAttribute('href'));
    expect(hrefs).toContain(`/admin/chargebacks?accountId=${ACCOUNT}`);
  });
});

describe('who can open the section', () => {
  it('has no menu item and no page for staff without chargebacks:read', async () => {
    mockStaffApi({ ...as(['merchants:read', 'payments:read']), ...list([row()]) });
    renderApp('/admin/chargebacks');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Chargebacks' })).not.toBeInTheDocument();
  });

  it('shows the menu item after Payments for staff who may read', async () => {
    mockStaffApi({ ...as(READ), ...list([row()]) });
    renderApp('/admin/chargebacks');
    await screen.findByText('buyer@example.com');
    const nav = screen.getByRole('navigation', { name: 'Staff console' });
    const names = within(nav)
      .getAllByRole('link')
      .map((l) => l.textContent);
    expect(names.indexOf('Chargebacks')).toBe(names.indexOf('Payments') + 1);
  });

  it('an administrator holds both new permissions', () => {
    expect(STAFF_PERMISSIONS).toEqual(expect.arrayContaining(['chargebacks:read', 'chargebacks:manage']));
  });
});

describe('the detail', () => {
  it('shows the merchant, its signals, the customer, the payment, the chargeback and the timeline in plain words', async () => {
    mockStaffApi({
      ...as(READ),
      ...withDetail(
        detail({
          events: [
            {
              id: 'cbe_1',
              at: '2026-04-01T10:00:00.000Z',
              type: 'opened',
              actor: 'staff',
              data: { reason: 'fraudulent', source: 'staff', amount: 12_500 },
              visibility: 'merchant',
              by: 'Sam Reviewer',
              note: null,
            },
            {
              id: 'cbe_2',
              at: '2026-04-01T10:00:00.000Z',
              type: 'funds_debited',
              actor: 'system',
              data: { amount: 12_500, currency: 'USD' },
              visibility: 'merchant',
              by: null,
              note: null,
            },
            {
              id: 'cbe_3',
              at: '2026-04-01T11:00:00.000Z',
              type: 'note',
              actor: 'staff',
              data: {},
              visibility: 'staff',
              by: 'Sam Reviewer',
              note: 'Same e-mail as case 12.',
            },
            {
              id: 'cbe_4',
              at: '2026-04-02T10:00:00.000Z',
              type: 'responded',
              actor: 'merchant',
              data: { kind: 'contest', late: 1 },
              visibility: 'merchant',
              by: null,
              note: null,
            },
          ],
        }),
      ),
    });
    renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByRole('heading', { name: 'Chargeback of $125.00' })).toBeInTheDocument();
    const merchantCard = screen.getByRole('region', { name: 'Merchant' });
    expect(within(merchantCard).getByText('Grace Hopper')).toBeInTheDocument();
    expect(within(merchantCard).getByRole('link', { name: ACCOUNT })).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(within(merchantCard).getByText('Verified')).toBeInTheDocument();
    const signals = screen.getByRole('region', { name: 'Merchant signals' });
    expect(within(signals).getByText('40')).toBeInTheDocument();
    expect(within(signals).getByText('2.50 %')).toBeInTheDocument();
    expect(within(signals).getByText('$125.00')).toBeInTheDocument();
    expect(within(signals).getAllByText(/last 90 days|From 1\.00 %/).length).toBeGreaterThan(0);
    const payment = screen.getByRole('region', { name: 'Payment' });
    expect(within(payment).getByText('$4.00')).toBeInTheDocument(); // the fee
    expect(within(payment).getByText('$121.00')).toBeInTheDocument(); // the net
    const timeline = screen.getByRole('region', { name: 'Timeline' });
    expect(within(timeline).getByText('Chargeback opened for $125.00 (fraudulent), registered by Sam Reviewer.')).toBeInTheDocument();
    expect(within(timeline).getByText("$125.00 was debited from the merchant's balance.")).toBeInTheDocument();
    expect(within(timeline).getByText('Internal')).toBeInTheDocument(); // the staff note is marked
    expect(within(timeline).getByText('Same e-mail as case 12.')).toBeInTheDocument();
    expect(within(timeline).getByText('The merchant contested the chargeback after the deadline.')).toBeInTheDocument();
    expect(screen.getByText("Waiting for the merchant's answer")).toBeInTheDocument();
  });

  it('the rate is calm, flagged or high at the stated thresholds, and the help text says where they are', async () => {
    expect([49, 99].map(rateTone)).toEqual(['good', 'good']);
    expect([RATE_WARN_BPS, 199].map(rateTone)).toEqual(['warn', 'warn']);
    expect([RATE_HIGH_BPS, 900].map(rateTone)).toEqual(['bad', 'bad']);
    expect(formatRate(250)).toBe('2.50 %');
    expect(formatRate(5)).toBe('0.05 %');
    for (const [bps, cls] of [
      [50, 'badge-good'],
      [150, 'badge-warn'],
      [250, 'badge-bad'],
    ] as const) {
      mockStaffApi({ ...as(READ), ...withDetail(detail({ signals: { merchant: { ...detail().signals.merchant, rateBps: bps } } })) });
      const { unmount } = renderApp(`/admin/chargebacks/${ID}`);
      const badge = await screen.findByText(formatRate(bps));
      expect(badge).toHaveClass(cls);
      expect(badge.parentElement).toHaveAttribute('title', expect.stringContaining('From 1.00 % it is flagged, from 2.00 % it is high'));
      unmount();
    }
  });

  it('says plainly when the customer has charged back before, or pays several merchants, and stays quiet otherwise', async () => {
    mockStaffApi({ ...as(READ), ...withDetail(detail({ signals: { customer: { payments: 5, chargebacks: 3, merchants: 2 } } })) });
    const first = renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByText('This customer has charged back before')).toBeInTheDocument();
    expect(screen.getByText('2 other chargebacks on the platform and payments to 2 different merchants.')).toBeInTheDocument();
    first.unmount();
    mockStaffApi({ ...as(READ), ...withDetail(detail({ signals: { customer: { payments: 2, chargebacks: 1, merchants: 2 } } })) });
    const second = renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByText('This customer pays several merchants')).toBeInTheDocument();
    second.unmount();
    mockStaffApi({ ...as(READ), ...withDetail() });
    renderApp(`/admin/chargebacks/${ID}`);
    await screen.findByRole('heading', { name: 'Chargeback of $125.00' });
    expect(screen.queryByText(/This customer/)).not.toBeInTheDocument();
  });

  it('shows what the merchant wrote as PLAIN TEXT, line breaks kept: markup and script are text, never elements', async () => {
    const hostile = 'Line one\n<script>alert(1)</script>\n<img src=x onerror="alert(2)"> <b>bold?</b>';
    mockStaffApi({
      ...as(READ),
      ...withDetail(
        detail({
          chargeback: {
            status: 'under_review',
            response: { kind: 'contest', text: hostile, respondedAt: '2026-04-02T10:00:00.000Z', respondedBy: 'Grace Hopper' },
          },
          events: [
            {
              id: 'cbe_n',
              at: '2026-04-02T11:00:00.000Z',
              type: 'note',
              actor: 'staff',
              data: {},
              visibility: 'staff',
              by: 'Sam Reviewer',
              note: '<img src=y onerror="alert(3)">',
            },
          ],
        }),
      ),
    });
    renderApp(`/admin/chargebacks/${ID}`);
    const answer = await screen.findByTestId('merchant-answer');
    expect(answer.textContent).toBe(hostile);
    expect(answer.querySelector('script, img, b')).toBeNull();
    expect(answer).toHaveClass('adm-answer'); // pre-wrap in admin.css (checked in a real browser)
    expect(document.querySelector('img[src="x"], img[src="y"], script')).toBeNull(); // nothing the merchant or a colleague wrote became an element
    expect(screen.getByText('<img src=y onerror="alert(3)">')).toBeInTheDocument();
    expect(screen.getByText('Contested')).toBeInTheDocument();
    expect(screen.getByText(/Grace Hopper · /)).toBeInTheDocument();
  });

  it('says so clearly when there is no answer yet, and warns when the deadline passed', async () => {
    mockStaffApi({ ...as(READ), ...withDetail(detail({ chargeback: { overdue: true } })) });
    renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByText('The deadline passed and the merchant has not answered')).toBeInTheDocument();
    expect(screen.getByText(/No answer yet\. The deadline has passed\./)).toBeInTheDocument();
  });

  it('a chargeback that does not exist says so', async () => {
    mockStaffApi({ ...as(READ), [`GET /api/admin/chargebacks/${ID}`]: apiError(404, 'not_found', 'Chargeback not found.') });
    renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByText('Chargeback not found')).toBeInTheDocument();
  });

  it('a person who may only read sees no action and is told why', async () => {
    mockStaffApi({ ...as(READ), ...withDetail() });
    renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByText(/Your role can look at chargebacks but not change them/)).toBeInTheDocument();
    for (const name of ['Record the decision', 'Add an internal note'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('a decided chargeback shows its outcome, has no decision form and still takes notes', async () => {
    mockStaffApi({ ...as(MANAGE), ...withDetail(detail({ chargeback: { status: 'won', resolvedAt: '2026-04-05T10:00:00.000Z' } })) });
    renderApp(`/admin/chargebacks/${ID}`);
    expect(await screen.findByText('Decided: won')).toBeInTheDocument();
    expect(screen.getByText(/The amount was returned to the merchant's balance/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record the decision' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add an internal note' })).toBeInTheDocument();
  });
});

describe('recording the decision', () => {
  const decisionRoutes = (extra: Routes = {}, stepUp = true): Routes => ({
    ...as(MANAGE, { stepUp }),
    ...withDetail(),
    ...extra,
  });

  it('explains the money, needs a choice, and sends the decision with the optional internal note (step-up already open: no code asked)', async () => {
    const m = mockStaffApi(
      decisionRoutes({
        [`POST /api/admin/chargebacks/${ID}/decision`]: {
          body: detail({ chargeback: { status: 'won', resolvedAt: '2026-04-05T10:00:00.000Z' } }),
        },
      }),
    );
    renderApp(`/admin/chargebacks/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Record the decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record the decision' });
    expect(
      within(dialog).getByText(/Won returns the amount to the merchant's balance\. Lost keeps it debited\. This cannot be undone\./),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Authenticator code')).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(await within(dialog).findByText('Choose the provider’s decision')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false); // nothing was sent
    await userEvent.selectOptions(within(dialog).getByLabelText(/Provider's decision/), 'won');
    await userEvent.type(within(dialog).getByLabelText(/Internal note/), 'Provider accepted the delivery proof.');
    expect(within(dialog).getByText('Only staff can read this. The merchant never sees it.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() =>
      expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({ outcome: 'won', note: 'Provider accepted the delivery proof.' }),
    );
    expect(m.calls.find((c) => c.method === 'POST')?.url).toBe(`/api/admin/chargebacks/${ID}/decision`);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Record the decision' })).not.toBeInTheDocument());
  });

  it('asks for a fresh authenticator code first when the step-up has run out, then sends the decision', async () => {
    let stepped = false;
    const m = mockStaffApi({
      ...decisionRoutes({ [`POST /api/admin/chargebacks/${ID}/decision`]: { body: detail() } }, false),
      'GET /api/admin/auth/session': () => ({
        body: staffSession('admin', { permissions: [...MANAGE], stepUpUntil: stepped ? inFuture() : null }),
      }),
      'POST /api/admin/auth/reauth': () => {
        stepped = true;
        return ok;
      },
    });
    renderApp(`/admin/chargebacks/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Record the decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record the decision' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/Provider's decision/), 'lost');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() =>
      expect(m.calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([
        '/api/admin/auth/reauth',
        `/api/admin/chargebacks/${ID}/decision`,
      ]),
    );
    expect(m.calls.filter((c) => c.method === 'POST')[1]?.body).toEqual({ outcome: 'lost' });
  });

  it('when the server says the step-up expired, the code field comes back and nothing is lost; any other refusal is shown in the dialog', async () => {
    let n = 0;
    mockStaffApi(
      decisionRoutes({
        [`POST /api/admin/chargebacks/${ID}/decision`]: () => {
          n += 1;
          return n === 1
            ? apiError(403, 'recent_auth_required', 'Enter a new authenticator code to continue.')
            : apiError(409, 'conflict', 'This chargeback was already decided.');
        },
      }),
    );
    renderApp(`/admin/chargebacks/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Record the decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record the decision' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/Provider's decision/), 'won');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(await within(dialog).findByText('Enter a new code from your authenticator app to continue')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Authenticator code')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Provider's decision/)).toHaveValue('won'); // the choice is kept
  });
});

describe('internal notes', () => {
  it('are written for staff only, need text, and are sent as the note', async () => {
    const m = mockStaffApi({
      ...as(MANAGE),
      ...withDetail(),
      [`POST /api/admin/chargebacks/${ID}/notes`]: { status: 201, body: detail() },
    });
    renderApp(`/admin/chargebacks/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Add an internal note' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an internal note' });
    expect(
      within(dialog).getByText('Only staff can read this. The merchant never sees it.', { selector: 'p, span, div' }),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add note' }));
    expect(await within(dialog).findByText('Write a note')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(within(dialog).getByLabelText('Note'), 'Called the merchant.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({ text: 'Called the merchant.' }));
  });
});

describe('registering a chargeback', () => {
  const open = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Register a chargeback' }));
    return screen.findByRole('dialog', { name: 'Register a chargeback' });
  };
  const fill = async (dialog: HTMLElement, v: { payment?: string; reason?: string; amount?: string; note?: string }) => {
    if (v.payment !== undefined) await userEvent.type(within(dialog).getByLabelText(/Payment id/), v.payment);
    if (v.reason) await userEvent.selectOptions(within(dialog).getByLabelText(/Reason/), v.reason);
    if (v.amount) await userEvent.type(within(dialog).getByLabelText(/Disputed amount/), v.amount);
    if (v.note) await userEvent.type(within(dialog).getByLabelText(/Internal note/), v.note);
  };

  it('is offered to people who may manage; validates the fields before sending anything', async () => {
    const m = mockStaffApi({ ...as(MANAGE), ...list([]) });
    renderApp('/admin/chargebacks');
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register chargeback' }));
    expect(await within(dialog).findByText('Enter the payment id (it starts with cashew_id_)')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Choose a reason').length).toBeGreaterThan(1); // the placeholder option and the error
    await fill(dialog, { payment: 'pay_0000000000000009', reason: 'general', amount: 'twelve' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register chargeback' }));
    expect(await within(dialog).findByText(/Enter an amount like 25\.00/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('sends the amount in minor units, then opens the new chargeback', async () => {
    const created = detail({ chargeback: { id: 'cbk_0000000000000099', source: 'staff' } });
    const m = mockStaffApi({
      ...as(MANAGE),
      ...list([]),
      'POST /api/admin/chargebacks': { status: 201, body: created },
      'GET /api/admin/chargebacks/cbk_0000000000000099': { body: created },
    });
    const { router } = renderApp('/admin/chargebacks');
    const dialog = await open();
    await fill(dialog, { payment: 'pay_0000000000000009', reason: 'unrecognized', amount: '25.50', note: 'Reported by the acquirer.' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register chargeback' }));
    await waitFor(() =>
      expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({
        paymentId: 'pay_0000000000000009',
        reason: 'unrecognized',
        amount: 2550,
        note: 'Reported by the acquirer.',
      }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/chargebacks/cbk_0000000000000099'));
  });

  it('leaves the amount out when empty (the whole payment) and says what went wrong in plain words', async () => {
    let n = 0;
    const m = mockStaffApi({
      ...as(MANAGE),
      ...list([]),
      'POST /api/admin/chargebacks': () => {
        n += 1;
        return n === 1
          ? apiError(404, 'not_found', 'Payment not found.')
          : n === 2
            ? apiError(409, 'conflict', 'This payment already has a chargeback.')
            : apiError(400, 'validation_error', 'The disputed amount cannot be more than the payment.', {
                fields: { amount: 'Must be between 1 and the payment amount' },
              });
      },
    });
    renderApp('/admin/chargebacks');
    const dialog = await open();
    await fill(dialog, { payment: 'pay_0000000000000009', reason: 'general' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register chargeback' }));
    expect(await within(dialog).findByText('No payment has this id. Check it and try again.')).toBeInTheDocument();
    expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({ paymentId: 'pay_0000000000000009', reason: 'general' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register chargeback' }));
    expect(
      await within(dialog).findByText(/This payment already has a chargeback\. A payment can have one chargeback/),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register chargeback' }));
    expect(await within(dialog).findByText('The disputed amount cannot be more than the payment.')).toBeInTheDocument();
  });
});

describe('the staff access picker with the two new permissions', () => {
  function Harness({ onChange }: { onChange: (v: readonly StaffPermission[]) => void }) {
    const [value, setValue] = useState<StaffPermission[]>([]);
    return (
      <PermissionPicker
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
    );
  }

  it('lists them under their own area; managing brings what it needs and unticking what is needed removes it', async () => {
    let latest: readonly StaffPermission[] = [];
    render(<Harness onChange={(v) => (latest = v)} />);
    const area = screen.getByRole('group', { name: /Chargebacks/ });
    expect(within(area).getByLabelText('View chargebacks')).toBeInTheDocument();
    expect(within(area).getByLabelText('Manage chargebacks')).toBeInTheDocument();
    await userEvent.click(within(area).getByLabelText('Manage chargebacks'));
    expect([...latest].sort()).toEqual(['chargebacks:manage', 'chargebacks:read', 'merchants:read', 'payments:read']);
    expect(screen.getAllByText(/Includes: /).length).toBeGreaterThan(0);
    await userEvent.click(within(area).getByLabelText('View chargebacks'));
    expect(latest).not.toContain('chargebacks:manage'); // it needs the permission that was removed
    expect(screen.getByRole('status')).toHaveTextContent(/Also removed, because it needs this: Manage chargebacks/);
  });
});
