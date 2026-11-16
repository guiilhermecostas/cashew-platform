import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESERVE_LIMITS, type StaffPermission } from '@cashew/shared';
import { renderApp } from '../../test/helpers';
import { apiError, inFuture, merchant, mockStaffApi, staffSession, type Routes } from '../../test/admin';
import { bpsToPercentText, formatPercent, parseHoldDays, parsePercentToBps, reserveEventSentence } from './reserveLabels';
import { explainReserveError, validateLockForm, validateReleaseForm } from './reserveForm';
import { ApiError } from '../../lib/api';

vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const ID = 'rsv_0000000000000001';
const ACCOUNT = 'acct_merchant_0000001';
const READ: StaffPermission[] = ['reserves:read', 'merchants:read', 'payments:read'];
const MANAGE: StaffPermission[] = [...READ, 'reserves:manage'];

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
  accountId: ACCOUNT,
  merchantName: 'Grace Hopper',
  merchantEmail: 'grace@acme.test',
  paymentId: 'pay_0000000000000001',
  currency: 'USD',
  saleAmount: 10_000,
  percentBps: 1000,
  amount: 1000,
  released: 0,
  held: 1000,
  status: 'held',
  createdAt: '2026-04-01T10:00:00.000Z',
  releaseOn: '2099-06-30T10:00:00.000Z',
  locked: false,
  ...over,
});
const list = (items: object[], totals: object[] = [{ currency: 'USD', held: 1000, count: 1 }]): Routes => ({
  'GET /api/admin/reserves': { body: { data: items, nextCursor: null, totals } },
});

const detail = (over: { reserve?: Record<string, unknown>; events?: object[] } = {}) => ({
  reserve: row(over.reserve),
  payment: {
    id: 'pay_0000000000000001',
    amount: 10_000,
    fee: 320,
    status: 'succeeded',
    method: 'card',
    customerEmail: 'buyer@example.com',
    createdAt: '2026-04-01T10:00:00.000Z',
  },
  events: over.events ?? [
    {
      id: 'rse_1',
      at: '2026-04-01T10:00:00.000Z',
      kind: 'held',
      amount: 1000,
      actor: 'system',
      by: null,
      chargebackId: null,
      note: null,
      reason: null,
    },
  ],
});
const withDetail = (d = detail()): Routes => ({ [`GET /api/admin/reserves/${ID}`]: { body: d } });

describe('the pure helpers', () => {
  it('turns what a person types into basis points exactly, and refuses everything else', () => {
    expect(parsePercentToBps('12.5')).toBe(1250);
    expect(parsePercentToBps('10')).toBe(1000);
    expect(parsePercentToBps('10 %')).toBe(1000);
    expect(parsePercentToBps('0')).toBe(0);
    expect(parsePercentToBps('0.25')).toBe(25);
    expect(parsePercentToBps('100')).toBe(10_000);
    for (const bad of ['', 'abc', '100.01', '101', '-1', '1.234', '1,5', '1e2', '  ']) expect(parsePercentToBps(bad)).toBeNull();
    expect(formatPercent(1250)).toBe('12.50 %');
    expect(bpsToPercentText(1250)).toBe('12.5');
    expect(bpsToPercentText(0)).toBe('0');
  });
  it('keeps the hold days inside the contract', () => {
    expect(parseHoldDays('1')).toBe(1);
    expect(parseHoldDays('90')).toBe(RESERVE_LIMITS.maxHoldDays);
    for (const bad of ['0', '91', '1.5', '', 'x', '-3']) expect(parseHoldDays(bad)).toBeNull();
  });
  it('words every kind of event', () => {
    const base = { actor: 'system' as const, by: null, reason: null };
    expect(reserveEventSentence({ ...base, kind: 'held', amount: 1000 }, 'USD')).toBe('$10.00 was held back from the sale.');
    expect(reserveEventSentence({ ...base, kind: 'released', amount: 1000, reason: 'scheduled' }, 'USD')).toBe(
      '$10.00 was released on schedule.',
    );
    expect(reserveEventSentence({ actor: 'staff', by: 'Sam', kind: 'released', amount: 500, reason: 'manual' }, 'USD')).toBe(
      '$5.00 was released by Sam.',
    );
    expect(reserveEventSentence({ ...base, kind: 'covered_chargeback', amount: 500 }, 'USD')).toBe(
      '$5.00 was used to cover a lost chargeback.',
    );
    expect(reserveEventSentence({ ...base, kind: 'sale_refunded', amount: 500 }, 'USD')).toBe(
      '$5.00 was released because the sale was refunded.',
    );
  });
  it('checks the release and lock forms and maps server answers onto fields', () => {
    expect(validateReleaseForm({ amount: '', note: '', code: '123456' }, { partial: true, held: 1000 })).toEqual({});
    expect(validateReleaseForm({ amount: '10.01', note: '', code: '123456' }, { partial: true, held: 1000 }).amount).toBe(
      'That is more than is held',
    );
    expect(validateReleaseForm({ amount: 'x', note: '', code: '12' }, { partial: true, held: 1000 })).toMatchObject({
      amount: expect.any(String),
      code: expect.any(String),
    });
    expect(validateReleaseForm({ amount: '99999', note: '', code: '123456' }, { partial: false, held: 0 })).toEqual({}); // no amount for a whole merchant
    expect(validateLockForm({ reason: 'short', confirm: 'lock', code: '1' })).toMatchObject({
      reason: expect.any(String),
      confirm: 'Type LOCK to confirm',
      code: expect.any(String),
    });
    expect(validateLockForm({ reason: 'Chargebacks from stolen cards', confirm: 'LOCK', code: '123456' })).toEqual({});
    const wrong = explainReserveError(new ApiError(401, 'mfa_invalid', 'That code is not right.'));
    expect(wrong).toMatchObject({ errors: { code: 'That code is not right.' }, clearCode: true });
    expect(explainReserveError(new ApiError(409, 'conflict', 'Nothing is held for this merchant.'))).toMatchObject({ clearCode: false });
  });
});

describe('the list', () => {
  it('shows the sale, the merchant, the percentage, what is retained, held and released, and the totals the server computed', async () => {
    const m = mockStaffApi({
      ...as(READ),
      ...list(
        [
          row(),
          row({
            id: 'rsv_0000000000000002',
            paymentId: 'pay_0000000000000002',
            status: 'partly_released',
            released: 400,
            held: 600,
            percentBps: 1250,
            amount: 1000,
            releaseOn: '2026-01-01T00:00:00.000Z',
          }),
          row({ id: 'rsv_0000000000000003', paymentId: 'pay_0000000000000003', status: 'released', released: 1000, held: 0, locked: true }),
        ],
        [
          { currency: 'USD', held: 1600, count: 2 },
          { currency: 'EUR', held: 25_000, count: 4 },
        ],
      ),
    });
    renderApp('/admin/reserves');
    expect(await screen.findByRole('link', { name: 'Open reserve of sale pay_0000000000000001' })).toHaveAttribute(
      'href',
      `/admin/reserves/${ID}`,
    );
    expect(screen.getAllByRole('link', { name: 'Open merchant Grace Hopper' })[0]).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    const table = screen.getByRole('table');
    for (const h of ['Sale', 'Merchant', 'Sale amount', 'Percent', 'Retained', 'Still held', 'Released', 'Status', 'Release on'])
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(within(table).getAllByText('10.00 %').length).toBe(2);
    expect(within(table).getByText('12.50 %')).toBeInTheDocument();
    expect(within(table).getByText('Held')).toBeInTheDocument();
    expect(within(table).getByText('Partly released')).toBeInTheDocument();
    const lockedRow = screen.getByRole('link', { name: 'Open reserve of sale pay_0000000000000003' }).closest('tr') as HTMLElement;
    expect(within(lockedRow).getByText('Released')).toBeInTheDocument();
    expect(within(lockedRow).getByText('Locked')).toBeInTheDocument();
    expect(within(table).getAllByText('Locked')).toHaveLength(1);
    expect(within(table).getAllByText('Overdue')).toHaveLength(1); // only the one still held after its date
    expect(lastQuery(m.calls, '/api/admin/reserves')).toEqual({ limit: '25' });
    // the totals strip is the server's figure, per currency (not a sum of the rows)
    const strip = screen.getByRole('region', { name: 'Held now' });
    expect(within(strip).getByText('Held now · USD')).toBeInTheDocument();
    expect(within(strip).getByText('$16.00')).toBeInTheDocument();
    expect(within(strip).getByText('Held now · EUR')).toBeInTheDocument();
    expect(within(strip).getByText('€250.00')).toBeInTheDocument();
    expect(within(strip).getByText('4 reserves')).toBeInTheDocument();
    // a person who may only read has no way to release
    expect(screen.queryByRole('button', { name: /Release the reserve/ })).not.toBeInTheDocument();
  });

  it('says so when nothing is held', async () => {
    mockStaffApi({ ...as(READ), ...list([], []) });
    renderApp('/admin/reserves');
    expect(await screen.findByText('No reserves yet')).toBeInTheDocument();
    expect(screen.getByText('Nothing is held right now')).toBeInTheDocument();
  });

  it('every filter goes into the query, amounts in minor units, dates as the local day', async () => {
    const m = mockStaffApi({ ...as(READ), ...list([row()]) });
    renderApp('/admin/reserves');
    await screen.findByText('Grace Hopper');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'partly_released');
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/reserves')).toMatchObject({ status: 'partly_released' }));
    await userEvent.selectOptions(screen.getByLabelText('Open'), 'true');
    await userEvent.selectOptions(screen.getByLabelText('Currency'), 'EUR');
    await userEvent.type(screen.getByLabelText('Minimum retained'), '25.50');
    await userEvent.type(screen.getByLabelText('Maximum retained'), '1,000');
    await userEvent.type(screen.getByLabelText('Sold from'), '2026-04-01');
    await userEvent.type(screen.getByLabelText('Sold to'), '2026-04-30');
    await userEvent.type(screen.getByLabelText('Merchant account id'), ACCOUNT);
    await userEvent.type(screen.getByLabelText('Search reserves'), 'buyer@example.com{Enter}');
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/reserves')).toMatchObject({ q: 'buyer@example.com' }));
    const q = lastQuery(m.calls, '/api/admin/reserves')!;
    expect(q).toMatchObject({
      limit: '25',
      status: 'partly_released',
      open: 'true',
      currency: 'EUR',
      accountId: ACCOUNT,
      minAmount: '2550',
      maxAmount: '100000',
      q: 'buyer@example.com',
    });
    expect(Date.parse(q.from!)).toBe(new Date(2026, 3, 1).getTime());
    expect(Date.parse(q.to!)).toBe(new Date(2026, 4, 1).getTime()); // the end day is included
    await userEvent.selectOptions(screen.getByLabelText('Open'), 'false');
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/reserves')).toMatchObject({ open: 'false' }));
  });

  it('refuses nonsense before it is sent, and a link from the merchant page brings its account id', async () => {
    const m = mockStaffApi({ ...as(READ), ...list([]) });
    renderApp(`/admin/reserves?accountId=${ACCOUNT}`);
    await screen.findByText('No reserves match your filters');
    expect(lastQuery(m.calls, '/api/admin/reserves')).toMatchObject({ accountId: ACCOUNT });
    const id = screen.getByLabelText('Merchant account id');
    await userEvent.clear(id);
    await userEvent.type(id, 'nope');
    expect(await screen.findByText('Not a valid account id (acct_…)')).toBeInTheDocument();
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/reserves')).not.toHaveProperty('accountId'));
    await userEvent.type(screen.getByLabelText('Minimum retained'), '50');
    await userEvent.type(screen.getByLabelText('Maximum retained'), '10');
    expect(await screen.findByText('The maximum is below the minimum')).toBeInTheDocument();
    expect(lastQuery(m.calls, '/api/admin/reserves')).not.toHaveProperty('maxAmount');
  });

  it('releases from a row: the fresh code travels in the body and is checked by the server', async () => {
    const m = mockStaffApi({
      ...as(MANAGE),
      ...list([row()]),
      'POST /api/admin/reserves/release': { body: { released: [{ currency: 'USD', amount: 1000 }], reserves: 1 } },
    });
    renderApp('/admin/reserves');
    await userEvent.click(await screen.findByRole('button', { name: 'Release the reserve of sale pay_0000000000000001' }));
    const dialog = await screen.findByRole('dialog', { name: 'Release held funds' });
    expect(within(dialog).getByTestId('release-preview')).toHaveTextContent('$10.00 USD');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release funds' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false); // nothing was sent without a code
    await userEvent.type(within(dialog).getByLabelText('Your authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release funds' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'POST')).toBeDefined());
    expect(m.calls.find((c) => c.method === 'POST')).toMatchObject({
      url: '/api/admin/reserves/release',
      body: { reserveId: ID, totpCode: '123456' },
    });
    expect(await screen.findByText('Released $10.00')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Release held funds' })).not.toBeInTheDocument());
  });
});

describe('who can open the section', () => {
  it('has no menu item and no page without reserves:read', async () => {
    mockStaffApi({ ...as(['merchants:read', 'payments:read']), ...list([row()]) });
    renderApp('/admin/reserves');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reserves' })).not.toBeInTheDocument();
  });

  it('shows the menu item after Chargebacks for staff who may read', async () => {
    mockStaffApi({ ...as([...READ, 'chargebacks:read']), ...list([row()]) });
    renderApp('/admin/reserves');
    await screen.findByText('Grace Hopper');
    const nav = screen.getByRole('navigation', { name: 'Staff console' });
    const names = within(nav)
      .getAllByRole('link')
      .map((l) => l.textContent);
    expect(names.indexOf('Reserves')).toBe(names.indexOf('Chargebacks') + 1);
  });
});

describe('the detail', () => {
  it('shows the sale, the merchant, the terms and the timeline in plain words; text from the server is shown literally', async () => {
    mockStaffApi({
      ...as(READ),
      ...withDetail(
        detail({
          reserve: { status: 'partly_released', released: 400, held: 600 },
          events: [
            {
              id: 'rse_1',
              at: '2026-04-01T10:00:00.000Z',
              kind: 'held',
              amount: 1000,
              actor: 'system',
              by: null,
              chargebackId: null,
              note: null,
              reason: null,
            },
            {
              id: 'rse_2',
              at: '2026-05-01T10:00:00.000Z',
              kind: 'released',
              amount: 400,
              actor: 'staff',
              by: '<img src=x onerror=alert(1)>',
              chargebackId: null,
              note: '<b>trusted</b> customer',
              reason: 'manual',
            },
          ],
        }),
      ),
    });
    renderApp(`/admin/reserves/${ID}`);
    expect(await screen.findByRole('heading', { name: 'Reserve of $10.00' })).toBeInTheDocument();
    expect(screen.getByText('Partly released')).toBeInTheDocument();
    expect(screen.getByText('$10.00 was held back from the sale.')).toBeInTheDocument();
    expect(screen.getByText('$4.00 was released by <img src=x onerror=alert(1)>.')).toBeInTheDocument();
    expect(screen.getByText('<b>trusted</b> customer')).toBeInTheDocument();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    const reserve = screen.getByRole('region', { name: 'The reserve' });
    expect(within(reserve).getByText('10.00 %')).toBeInTheDocument();
    expect(within(reserve).getByText('$6.00')).toBeInTheDocument();
    expect(screen.getByText('buyer@example.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ACCOUNT })).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(screen.queryByRole('button', { name: 'Release held funds' })).not.toBeInTheDocument(); // read-only
  });

  it('a locked reserve says so and offers no release', async () => {
    mockStaffApi({ ...as(MANAGE), ...withDetail(detail({ reserve: { locked: true } })) });
    renderApp(`/admin/reserves/${ID}`);
    expect(await screen.findByText('This merchant’s reserve is locked permanently')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release held funds' })).not.toBeInTheDocument();
  });

  it('releases part of it: the amount goes in minor units with the note, and a wrong code is shown on the field and emptied', async () => {
    let calls = 0;
    const m = mockStaffApi({
      ...as(MANAGE),
      ...withDetail(),
      'POST /api/admin/reserves/release': () =>
        ++calls === 1
          ? apiError(401, 'mfa_invalid', 'That code is not right. Wait for the next one and try again.')
          : { body: { released: [{ currency: 'USD', amount: 250 }], reserves: 1 } },
    });
    renderApp(`/admin/reserves/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Release held funds' }));
    const dialog = await screen.findByRole('dialog', { name: 'Release held funds' });
    await userEvent.type(within(dialog).getByLabelText(/^Amount/), '25.00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release funds' }));
    expect(await within(dialog).findByText('That is more than is held')).toBeInTheDocument();
    const amount = within(dialog).getByLabelText(/^Amount/);
    await userEvent.clear(amount);
    await userEvent.type(amount, '2.50');
    expect(within(dialog).getByTestId('release-preview')).toHaveTextContent('$2.50 USD');
    await userEvent.type(within(dialog).getByLabelText(/Note/), 'Agreed by phone');
    await userEvent.type(within(dialog).getByLabelText('Your authenticator code'), '111111');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release funds' }));
    expect((await within(dialog).findAllByText('That code is not right. Wait for the next one and try again.')).length).toBeGreaterThan(0);
    expect(within(dialog).getByLabelText('Your authenticator code')).toHaveValue(''); // a code is never reused
    expect(within(dialog).getByLabelText(/^Amount/)).toHaveValue('2.50'); // nothing else is lost
    await userEvent.type(within(dialog).getByLabelText('Your authenticator code'), '222222');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release funds' }));
    await waitFor(() => expect(m.calls.filter((c) => c.method === 'POST')).toHaveLength(2));
    expect(m.calls.filter((c) => c.method === 'POST')[1]!.body).toEqual({
      reserveId: ID,
      amount: 250,
      note: 'Agreed by phone',
      totpCode: '222222',
    });
    expect(await screen.findByText('Released $2.50')).toBeInTheDocument();
  });

  it('an unknown reserve is not found', async () => {
    mockStaffApi({ ...as(READ), [`GET /api/admin/reserves/${ID}`]: apiError(404, 'not_found', 'Reserve not found.') });
    renderApp(`/admin/reserves/${ID}`);
    expect(await screen.findByText('Reserve not found')).toBeInTheDocument();
  });
});

describe('the merchant page card', () => {
  const merchantRoutes = (perms: readonly StaffPermission[], reserve: object, extra: Routes = {}): Routes => ({
    ...as(perms),
    [`GET /api/admin/merchants/${ACCOUNT}`]: {
      body: {
        ...merchant(),
        kycSubmittedAt: '2026-04-01T09:00:00.000Z',
        kycReviewedAt: '2026-04-02T09:00:00.000Z',
        kycRejectionReason: null,
        blockedBy: null,
        blockReason: null,
        users: [merchant().owner],
        payoutAccounts: [],
        live: [],
        recentPayments: [],
        recentActivity: [],
      },
    },
    [`GET /api/admin/merchants/${ACCOUNT}/reserve`]: { body: reserve },
    ...extra,
  });
  const terms = (over: Record<string, unknown> = {}) => ({ percentBps: 0, holdDays: 90, lockedAt: null, lockReason: null, ...over });
  const summary = (over: Record<string, unknown> = {}) => ({
    terms: terms(),
    held: [],
    released: [],
    ...over,
  });
  const card = async () => within((await screen.findByRole('heading', { name: 'Reserve', level: 2 })).closest('section') as HTMLElement);

  it('everybody starts at 0 %: it says so, and a read-only role has no buttons', async () => {
    mockStaffApi(merchantRoutes(READ, summary()));
    renderApp(`/admin/merchants/${ACCOUNT}`);
    const c = await card();
    expect(await c.findByText('0.00 %')).toBeInTheDocument();
    expect(c.getByText('No reserve')).toBeInTheDocument();
    expect(c.getByText('90 days')).toBeInTheDocument();
    expect(c.getByRole('link', { name: 'View reserves' })).toHaveAttribute('href', `/admin/reserves?accountId=${ACCOUNT}`);
    expect(c.queryByRole('button')).toBeNull();
  });

  it('shows what is held and released per currency', async () => {
    mockStaffApi(
      merchantRoutes(
        READ,
        summary({
          terms: terms({ percentBps: 1000, holdDays: 30 }),
          held: [{ currency: 'USD', held: 5000, reserves: 3 }],
          released: [{ currency: 'EUR', released: 1200 }],
        }),
      ),
    );
    renderApp(`/admin/merchants/${ACCOUNT}`);
    const c = await card();
    expect(await c.findByText('10.00 %')).toBeInTheDocument();
    expect(c.getByText('Custom')).toBeInTheDocument();
    expect(c.getByTestId('reserve-held')).toHaveTextContent('$50.00 USD (3)');
    expect(c.getByText('€12.00 EUR')).toBeInTheDocument();
    expect(c.getByText('30 days')).toBeInTheDocument();
  });

  it('saves the terms: 12.5 % is sent as 1250 basis points; nonsense is refused before anything is sent', async () => {
    const m = mockStaffApi(
      merchantRoutes(MANAGE, summary(), {
        [`PUT /api/admin/merchants/${ACCOUNT}/reserve`]: (_u, body) => ({
          body: summary({ terms: terms(body as Record<string, unknown>) }),
        }),
      }),
    );
    renderApp(`/admin/merchants/${ACCOUNT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit terms' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change this merchant’s reserve' });
    const percent = within(dialog).getByLabelText('Percent of each sale (%)');
    expect(percent).toHaveValue('0');
    await userEvent.clear(percent);
    await userEvent.type(percent, '120');
    await userEvent.clear(within(dialog).getByLabelText('Hold for (days)'));
    await userEvent.type(within(dialog).getByLabelText('Hold for (days)'), '91');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save reserve' }));
    expect(await within(dialog).findByText(/Enter a percentage from 0 to 100/)).toBeInTheDocument();
    expect(within(dialog).getByText('Enter a whole number of days from 1 to 90')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
    await userEvent.clear(percent);
    await userEvent.type(percent, '12.5');
    await userEvent.clear(within(dialog).getByLabelText('Hold for (days)'));
    await userEvent.type(within(dialog).getByLabelText('Hold for (days)'), '30');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save reserve' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'PUT')).toBeDefined());
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toEqual({ percentBps: 1250, holdDays: 30 });
    expect(await screen.findByText('Reserve terms saved')).toBeInTheDocument();
    expect(await (await card()).findByText('12.50 %')).toBeInTheDocument();
  });

  it('releases everything held for the merchant with a fresh code', async () => {
    const m = mockStaffApi(
      merchantRoutes(MANAGE, summary({ terms: terms({ percentBps: 500 }), held: [{ currency: 'USD', held: 5000, reserves: 3 }] }), {
        'POST /api/admin/reserves/release': { body: { released: [{ currency: 'USD', amount: 5000 }], reserves: 3 } },
      }),
    );
    renderApp(`/admin/merchants/${ACCOUNT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Release held funds' }));
    const dialog = await screen.findByRole('dialog', { name: 'Release everything held for this merchant' });
    expect(within(dialog).getByTestId('release-preview')).toHaveTextContent('$50.00 USD');
    expect(within(dialog).queryByLabelText(/^Amount/)).toBeNull(); // no partial amount for a whole merchant
    await userEvent.type(within(dialog).getByLabelText('Your authenticator code'), '654321');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release funds' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'POST')).toBeDefined());
    expect(m.calls.find((c) => c.method === 'POST')!.body).toEqual({ accountId: ACCOUNT, totpCode: '654321' });
  });

  it('locks the reserve for good only with a reason, the typed word and a fresh code', async () => {
    const m = mockStaffApi(
      merchantRoutes(MANAGE, summary({ held: [{ currency: 'USD', held: 5000, reserves: 3 }] }), {
        [`POST /api/admin/merchants/${ACCOUNT}/reserve/lock`]: {
          body: summary({ terms: terms({ lockedAt: '2026-05-01T10:00:00.000Z', lockReason: 'x' }) }),
        },
      }),
    );
    renderApp(`/admin/merchants/${ACCOUNT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Lock permanently' }));
    const dialog = await screen.findByRole('dialog', { name: 'Lock this reserve permanently' });
    expect(within(dialog).getByText('This cannot be undone')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lock the reserve permanently' }));
    expect(await within(dialog).findByText('Say why (at least 10 characters)')).toBeInTheDocument();
    expect(within(dialog).getByText('Type LOCK to confirm', { selector: '[id$="-error"], .field-error, span, p' })).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(within(dialog).getByLabelText(/Why is it being locked/), 'Stolen cards confirmed by the provider');
    await userEvent.type(within(dialog).getByLabelText(/Type LOCK/), 'LOCK');
    await userEvent.type(within(dialog).getByLabelText('Your authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lock the reserve permanently' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'POST')).toBeDefined());
    expect(m.calls.find((c) => c.method === 'POST')!.body).toEqual({
      reason: 'Stolen cards confirmed by the provider',
      confirm: 'LOCK',
      totpCode: '123456',
    });
    expect(await screen.findByText('Reserve locked permanently')).toBeInTheDocument();
  });

  it('a locked reserve shows the badge and the reason literally, and offers no release or lock', async () => {
    mockStaffApi(
      merchantRoutes(
        MANAGE,
        summary({
          terms: terms({ lockedAt: '2026-05-01T10:00:00.000Z', lockReason: '<script>alert(1)</script> fraud' }),
          held: [{ currency: 'USD', held: 5000, reserves: 3 }],
        }),
      ),
    );
    renderApp(`/admin/merchants/${ACCOUNT}`);
    const c = await card();
    expect(await c.findByText('Locked permanently')).toBeInTheDocument();
    expect(c.getByText('<script>alert(1)</script> fraud')).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Release held funds' })).toBeNull();
    expect(c.queryByRole('button', { name: 'Lock permanently' })).toBeNull();
  });

  it('a person without reserves:read does not even see the card', async () => {
    mockStaffApi(merchantRoutes(['merchants:read'], summary()));
    renderApp(`/admin/merchants/${ACCOUNT}`);
    await screen.findByText('Grace Hopper', { selector: 'h1, h2, h3' });
    expect(screen.queryByRole('heading', { name: 'Reserve', level: 2 })).toBeNull();
  });
});
