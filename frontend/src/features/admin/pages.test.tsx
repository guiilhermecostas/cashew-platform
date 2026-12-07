import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_PERMISSIONS } from '@cashew/shared';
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
  staffMember,
  staffSession,
  verificationDetail,
  type Routes,
} from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof staffSession>[0], over: Parameters<typeof staffSession>[1] = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, over) },
});
const query = (calls: Array<{ url: string }>, path: string) => {
  const last = [...calls].reverse().find((c) => c.url.startsWith(path));
  return last ? Object.fromEntries(new URL(last.url, 'http://x').searchParams) : null;
};

describe('lists', () => {
  it('merchants: searches, filters by verification status and loads more pages', async () => {
    const m = mockStaffApi({
      ...as('support'),
      'GET /api/admin/merchants': (url) =>
        url.searchParams.get('cursor')
          ? page([
              merchant({
                accountId: 'acct_merchant_0000002',
                owner: { ...merchant().owner, name: 'Alan Turing', email: 'alan@acme.test' },
              }),
            ])
          : page([merchant()], 'next-1'),
    });
    renderApp('/admin/merchants');
    expect(await screen.findByText('grace@acme.test')).toBeInTheDocument();
    expect(screen.getByText('acct_merchant_0000001')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open merchant Grace Hopper' })).toHaveAttribute(
      'href',
      '/admin/merchants/acct_merchant_0000001',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('alan@acme.test')).toBeInTheDocument();
    expect(query(m.calls, '/api/admin/merchants')?.cursor).toBe('next-1');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Verification status'), 'pending_review');
    await waitFor(() => expect(query(m.calls, '/api/admin/merchants')).toMatchObject({ kycStatus: 'pending_review' }));
    expect(query(m.calls, '/api/admin/merchants')?.cursor).toBeUndefined();

    await userEvent.type(screen.getByLabelText('Search merchants'), 'grace');
    await waitFor(() => expect(query(m.calls, '/api/admin/merchants')).toMatchObject({ q: 'grace', kycStatus: 'pending_review' }));
    // what staff search for is personal data: it never goes into the address bar
    expect(window.location.search).toBe('');
  });

  it('merchants: empty (with and without filters) and error states', async () => {
    let fail = false;
    mockStaffApi({
      ...as('support'),
      'GET /api/admin/merchants': () => (fail ? apiError(403, 'forbidden', 'Not allowed.') : page([])),
    });
    renderApp('/admin/merchants');
    expect(await screen.findByText('No merchants yet')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search merchants'), 'nobody');
    expect(await screen.findByText('No merchants match your filters')).toBeInTheDocument();
    fail = true;
    await userEvent.clear(screen.getByLabelText('Search merchants'));
    await userEvent.type(screen.getByLabelText('Search merchants'), 'again');
    expect(await screen.findByText('We could not load the merchants')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('payments: Pix codes that are not payments (waiting, expired) are listed above with the partner reference; a payment status filter leaves them out', async () => {
    const charge = (over: Record<string, unknown> = {}) => ({
      id: 'cashew_id_AAAAAAAAAAAAAAA',
      mode: 'live',
      accountId: 'acct_merchant_0000001',
      merchantEmail: 'grace@acme.test',
      amount: 15_000,
      currency: 'BRL',
      pixStatus: 'pending',
      failureCode: null,
      description: null,
      customerEmail: 'maria@example.com',
      createdAt: '2026-12-07T03:21:32.000Z',
      expiresAt: '2026-12-08T03:21:44.000Z',
      provider: 'pix',
      providerRef: 'vpa501vo24',
      ...over,
    });
    const m = mockStaffApi({
      ...as('support'),
      'GET /api/admin/payments': page([]),
      'GET /api/admin/pix-charges': page([
        charge(),
        charge({
          id: 'cashew_id_BBBBBBBBBBBBBBB',
          pixStatus: 'expired',
          failureCode: 'pix_expired',
          amount: 1_000,
          providerRef: 'zzz999zz99',
        }),
      ]),
    });
    renderApp('/admin/payments');
    const region = await screen.findByRole('region', { name: 'Pix codes not paid yet' });
    const rows = within(region).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Pending', { selector: '.badge' })).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Processor ref: vpa501vo24')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Expired', { selector: '.badge' })).toBeInTheDocument();
    expect(query(m.calls, '/api/admin/pix-charges')).toMatchObject({ mode: 'live', limit: '25' });
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'failed');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Pix codes not paid yet' })).not.toBeInTheDocument());
  });

  it('payments: defaults to live, sends filters, converts the date range to whole local days', async () => {
    const m = mockStaffApi({
      ...as('support'),
      'GET /api/admin/pix-charges': page([]),
      'GET /api/admin/payments': page([
        {
          id: 'pay_1',
          mode: 'live',
          amount: 12_500,
          currency: 'USD',
          fee: 400,
          net: 12_100,
          status: 'succeeded',
          method: 'card',
          cardBrand: 'visa',
          description: null,
          customerEmail: 'buyer@shop.test',
          failureCode: null,
          createdAt: '2026-04-03T10:00:00.000Z',
          accountId: 'acct_merchant_0000001',
          merchantEmail: 'grace@acme.test',
          provider: 'stripe',
          providerRef: 'pi_3ProcessorRef0001',
        },
      ]),
    });
    renderApp('/admin/payments');
    expect(await screen.findByText('$125.00')).toBeInTheDocument();
    // staff see the processor's own reference under the sale id (merchants never do)
    expect(screen.getByText('Processor ref: pi_3ProcessorRef0001')).toBeInTheDocument();
    expect(query(m.calls, '/api/admin/payments')).toMatchObject({ mode: 'live', limit: '25' });
    expect(screen.getByRole('link', { name: 'grace@acme.test' })).toHaveAttribute('href', '/admin/merchants/acct_merchant_0000001');

    await userEvent.click(screen.getByRole('radio', { name: 'Test' }));
    await waitFor(() => expect(query(m.calls, '/api/admin/payments')).toMatchObject({ mode: 'test' }));
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'failed');
    await userEvent.selectOptions(screen.getByLabelText('Currency'), 'EUR');
    await userEvent.type(screen.getByLabelText('From'), '2026-04-01');
    await userEvent.type(screen.getByLabelText('To'), '2026-04-02');
    await waitFor(() => {
      const q = query(m.calls, '/api/admin/payments')!;
      expect(q).toMatchObject({ mode: 'test', status: 'failed', currency: 'EUR' });
      expect(Date.parse(q.createdTo!) - Date.parse(q.createdFrom!)).toBe(
        2 * 86_400_000 + (new Date(2026, 3, 3).getTimezoneOffset() - new Date(2026, 3, 1).getTimezoneOffset()) * 60_000,
      );
    });
  });

  it('payments: refuses an end date before the start date', async () => {
    const m = mockStaffApi({ ...as('support'), 'GET /api/admin/payments': page([]) });
    renderApp('/admin/payments');
    await screen.findByText('No payments yet');
    await userEvent.type(screen.getByLabelText('From'), '2026-04-10');
    await userEvent.type(screen.getByLabelText('To'), '2026-04-01');
    expect(await screen.findByText('The end date is before the start date')).toBeInTheDocument();
    expect(query(m.calls, '/api/admin/payments')?.createdTo).toBeUndefined();
  });

  it('audit log: administrators filter by event family; others cannot open it', async () => {
    const m = mockStaffApi({
      ...as('admin'),
      'GET /api/admin/audit': page([
        {
          id: 7,
          ts: '2026-04-03T10:00:00.000Z',
          type: 'admin.kyc.approved',
          accountId: 'acct_merchant_0000001',
          userId: null,
          ip: '203.0.113.9',
          meta: { staffId: 'stf_1' },
        },
      ]),
    });
    renderApp('/admin/audit');
    expect(await screen.findByText('admin.kyc.approved')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Event type'), 'admin.');
    await waitFor(() => expect(query(m.calls, '/api/admin/audit')).toMatchObject({ type: 'admin.', limit: '50' }));
    await userEvent.click(screen.getByText('View'));
    expect(screen.getByText(/"staffId": "stf_1"/)).toBeInTheDocument();
  });

  it('audit log is refused for a reviewer', async () => {
    mockStaffApi({ ...as('reviewer') });
    renderApp('/admin/audit');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
  });
});

describe('merchant detail', () => {
  const detail = {
    ...merchant({ kycStatus: 'pending_review' }),
    kycSubmittedAt: '2026-04-01T09:00:00.000Z',
    kycReviewedAt: null,
    kycRejectionReason: null,
    blockedBy: null,
    blockReason: null,
    users: [merchant().owner],
    payoutAccounts: [payoutAccount()],
    live: [{ currency: 'EUR', payments: 4, volume: 50_000, fees: 1_500, balance: 40_000 }],
    recentPayments: [],
    recentActivity: [{ id: 1, type: 'login.success', ts: '2026-04-03T10:00:00.000Z', ip: '203.0.113.9' }],
  };

  it('shows owner, verification, live figures, payout accounts and activity', async () => {
    mockStaffApi({
      ...as('reviewer'),
      'GET /api/admin/merchants/acct_merchant_0000001': { body: detail },
      'GET /api/admin/merchants/acct_merchant_0000001/fees': { body: merchantFees() },
      'GET /api/admin/fees/preview': {
        body: { amount: 10_000, fee: 320, net: 9_680, percentBps: 290, fixedAmount: 30, source: 'default', ruleId: 'fee_default_usd' },
      },
    });
    renderApp('/admin/merchants/acct_merchant_0000001');
    expect(await screen.findByRole('heading', { name: 'Grace Hopper' })).toBeInTheDocument();
    expect(screen.getByText('€500.00 · 4 payments')).toBeInTheDocument();
    expect(screen.getByText('Tron (TRC20) · TXyz12…9aBc')).toBeInTheDocument();
    expect(screen.getByText('login.success')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review verification' })).toHaveAttribute('href', '/admin/verifications/acct_merchant_0000001');
  });

  it('says so when the account does not exist', async () => {
    mockStaffApi({ ...as('support'), 'GET /api/admin/merchants/acct_gone': apiError(404, 'not_found', 'Not found.') });
    renderApp('/admin/merchants/acct_gone');
    expect(await screen.findByText('Merchant not found')).toBeInTheDocument();
  });
});

describe('verifications', () => {
  const item = {
    accountId: 'acct_merchant_0000001',
    status: 'pending_review',
    businessType: 'company',
    country: 'DE',
    submittedAt: '2026-04-01T09:00:00.000Z',
    reviewedAt: null,
    owner: { name: 'Grace Hopper', email: 'grace@acme.test' },
  };

  it('lists the queue first and switches to the history tabs', async () => {
    const m = mockStaffApi({ ...as('reviewer'), 'GET /api/admin/verifications': page([item]) });
    renderApp('/admin/verifications');
    expect(await screen.findByRole('link', { name: 'Open verification of Grace Hopper' })).toHaveAttribute(
      'href',
      '/admin/verifications/acct_merchant_0000001',
    );
    expect(query(m.calls, '/api/admin/verifications')).toMatchObject({ status: 'pending_review' });
    await userEvent.click(screen.getByRole('tab', { name: 'Rejected' }));
    await waitFor(() => expect(query(m.calls, '/api/admin/verifications')).toMatchObject({ status: 'rejected' }));
  });

  it('an empty queue says so', async () => {
    mockStaffApi({ ...as('reviewer'), 'GET /api/admin/verifications': page([]) });
    renderApp('/admin/verifications');
    expect(await screen.findByText('The queue is empty')).toBeInTheDocument();
  });

  it('detail: shows the application, masks identifying numbers, links documents for download', async () => {
    mockStaffApi({ ...as('reviewer'), 'GET /api/admin/verifications/acct_merchant_0000001': { body: verificationDetail() } });
    renderApp('/admin/verifications/acct_merchant_0000001');
    expect((await screen.findAllByText('Acme GmbH')).length).toBeGreaterThan(0);
    expect(screen.getByText('Registration number')).toBeInTheDocument();
    expect(screen.queryByText('HRB 123456')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show registration number' }));
    expect(screen.getByText('HRB 123456')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hide registration number' }));
    expect(screen.queryByText('HRB 123456')).not.toBeInTheDocument();

    const dl = screen.getByRole('link', { name: 'Download register.pdf' });
    expect(dl).toHaveAttribute('href', '/api/admin/verifications/acct_merchant_0000001/documents/doc_1/download');
    expect(dl).toHaveAttribute('download');
    expect(screen.getAllByText('Company registration').length).toBeGreaterThan(0);
    expect(document.title).toBe('Verification · Staff console');
  });

  it('detail: shows which document each file is, its side, the country checklist, and flags files uploaded under other rules', async () => {
    mockStaffApi({
      ...as('reviewer'),
      'GET /api/admin/verifications/acct_merchant_0000001': {
        body: verificationDetail({
          payoutAccounts: [], // (the payout wallets have their own tests)
          documents: [
            {
              id: 'doc_1',
              type: 'identity_document',
              kind: 'rg',
              kindLabel: 'RG (Registro Geral)',
              side: 'front',
              counts: false,
              originalName: 'rg-frente.png',
              mime: 'image/png',
              sizeBytes: 1024,
              uploadedAt: '2026-04-01T08:30:00.000Z',
            },
            {
              id: 'doc_2',
              type: 'proof_of_address',
              kind: null,
              kindLabel: null,
              side: null,
              counts: true,
              originalName: 'old-bill.pdf',
              mime: 'application/pdf',
              sizeBytes: 2048,
              uploadedAt: '2026-04-01T08:31:00.000Z',
            },
          ],
        }),
      },
    });
    renderApp('/admin/verifications/acct_merchant_0000001');
    const list = await screen.findByRole('list', { name: 'Documents required in Germany' });
    expect(within(list).getByText(/Handelsregisterauszug/)).toBeInTheDocument(); // the registration is complete: its kind is named
    expect(within(list).getByText(/Personalausweis \(ID card\): missing back/)).toBeInTheDocument(); // two-sided and half done
    const table = screen.getByRole('table', { name: 'Uploaded documents' });
    const rg = within(table).getByText('rg-frente.png').closest('tr')!;
    expect(within(rg).getByText('RG (Registro Geral)')).toBeInTheDocument();
    expect(within(rg).getByText(/front/)).toBeInTheDocument();
    expect(within(rg).getByText('Other rules')).toBeInTheDocument(); // it no longer counts under the merchant's country
    const old = within(table).getByText('old-bill.pdf').closest('tr')!;
    expect(within(old).getByText('Not specified')).toBeInTheDocument(); // uploaded before the country rules
    expect(within(old).queryByText('Other rules')).not.toBeInTheDocument();
  });

  it('detail: a support member cannot open it', async () => {
    mockStaffApi({ ...as('support') });
    renderApp('/admin/verifications/acct_merchant_0000001');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
  });

  it('detail: no decision buttons once it is decided; a rejection shows the reason', async () => {
    mockStaffApi({
      ...as('reviewer'),
      'GET /api/admin/verifications/acct_merchant_0000001': {
        body: verificationDetail({ status: 'rejected', rejectionReason: 'Document unreadable' }),
      },
    });
    renderApp('/admin/verifications/acct_merchant_0000001');
    expect(await screen.findByText(/Document unreadable/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  describe('decisions', () => {
    const route = (extra: Routes = {}, role: 'reviewer' | 'admin' = 'reviewer', session = {}) => ({
      ...as(role, session),
      'GET /api/admin/verifications/acct_merchant_0000001': { body: verificationDetail() },
      ...extra,
    });

    it('approve: asks for a fresh code first, then decides, then refreshes', async () => {
      let stepped = false;
      const m = mockStaffApi(
        route({
          'GET /api/admin/auth/session': () => ({ body: staffSession('reviewer', { stepUpUntil: stepped ? inFuture() : null }) }),
          'POST /api/admin/auth/reauth': () => {
            stepped = true;
            return ok;
          },
          'POST /api/admin/verifications/acct_merchant_0000001/approve': ok,
        }),
      );
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('dialog', { name: 'Approve this verification?' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve verification' }));
      expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
      expect(m.calls.some((c) => c.url.endsWith('/approve'))).toBe(false);

      await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve verification' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const urls = m.calls.map((c) => `${c.method} ${c.url}`);
      expect(urls.indexOf('POST /api/admin/auth/reauth')).toBeLessThan(
        urls.indexOf('POST /api/admin/verifications/acct_merchant_0000001/approve'),
      );
      expect(m.calls.find((c) => c.url.endsWith('/reauth'))?.body).toEqual({ code: '123456' });
      expect(m.calls.find((c) => c.url.endsWith('/approve'))?.headers['x-csrf-token']).toBe('staff-csrf-1');
      expect(await screen.findByText('Verification approved')).toBeInTheDocument();
    });

    it('approve: no code is asked while the step-up window is open', async () => {
      const m = mockStaffApi(
        route({ 'POST /api/admin/verifications/acct_merchant_0000001/approve': ok }, 'reviewer', { stepUpUntil: inFuture() }),
      );
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByLabelText('Authenticator code')).not.toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve verification' }));
      await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/approve'))).toBe(true));
      expect(m.calls.some((c) => c.url.endsWith('/reauth'))).toBe(false);
    });

    it('approve: a wrong code is reported and nothing is decided', async () => {
      const m = mockStaffApi(route({ 'POST /api/admin/auth/reauth': apiError(401, 'mfa_invalid', 'That code is not valid. Try again.') }));
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '000000');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve verification' }));
      expect(await within(dialog).findByText('That code is not valid. Try again.')).toBeInTheDocument();
      expect(m.calls.some((c) => c.url.endsWith('/approve'))).toBe(false);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('approve: the server asking for a new code reopens the code field and keeps the dialog', async () => {
      mockStaffApi(
        route(
          {
            'POST /api/admin/verifications/acct_merchant_0000001/approve': apiError(
              403,
              'recent_auth_required',
              'Confirm with your authenticator.',
            ),
          },
          'reviewer',
          { stepUpUntil: inFuture() },
        ),
      );
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve verification' }));
      expect(await within(dialog).findByLabelText('Authenticator code')).toBeInTheDocument();
      expect(within(dialog).getByText('Enter a new code from your authenticator app to continue')).toBeInTheDocument();
    });

    it('a failed decision shows the server message and stays open', async () => {
      mockStaffApi(
        route(
          {
            'POST /api/admin/verifications/acct_merchant_0000001/approve': apiError(
              409,
              'kyc_invalid_state',
              'Only applications under review can be approved.',
            ),
          },
          'reviewer',
          { stepUpUntil: inFuture() },
        ),
      );
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve verification' }));
      expect(await within(dialog).findByText('Only applications under review can be approved.')).toBeInTheDocument();
    });

    it('reject: a reason is required, and it is sent with the decision', async () => {
      const m = mockStaffApi(
        route({ 'POST /api/admin/verifications/acct_merchant_0000001/reject': ok }, 'reviewer', { stepUpUntil: inFuture() }),
      );
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
      const dialog = await screen.findByRole('dialog', { name: 'Reject this verification?' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Reject verification' }));
      expect(await within(dialog).findByText('Give the merchant a reason')).toBeInTheDocument();
      expect(m.calls.some((c) => c.url.endsWith('/reject'))).toBe(false);

      await userEvent.type(within(dialog).getByLabelText('Reason'), 'The document is not readable.');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Reject verification' }));
      await waitFor(() =>
        expect(m.calls.find((c) => c.url.endsWith('/reject'))?.body).toEqual({ reason: 'The document is not readable.' }),
      );
      expect(await screen.findByText('Verification rejected')).toBeInTheDocument();
    });

    it('cancel closes the dialog without sending anything', async () => {
      const m = mockStaffApi(route());
      renderApp('/admin/verifications/acct_merchant_0000001');
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(m.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    });
  });
});

describe('payout accounts', () => {
  const list = (items: object[]) => ({ 'GET /api/admin/payout-accounts': page(items) });

  it('lists wallets in review with the masked address only', async () => {
    const m = mockStaffApi({ ...as('reviewer'), ...list([payoutAccount()]) });
    renderApp('/admin/payout-accounts');
    expect(await screen.findByText('Main wallet')).toBeInTheDocument();
    expect(screen.getByText('Tron (TRC20) · TXyz12…9aBc')).toBeInTheDocument();
    expect(screen.getByText('Tron (TRC20)', { selector: 'td' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/TXyz12[A-Za-z0-9]{5,}9aBc/); // never more than the masked label
    expect(query(m.calls, '/api/admin/payout-accounts')).toMatchObject({ status: 'in_review' });
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }));
    await waitFor(() => expect(query(m.calls, '/api/admin/payout-accounts')).toMatchObject({ status: 'approved' }));
  });

  it('approve: step-up code, then the decision', async () => {
    let stepped = false;
    const m = mockStaffApi({
      ...list([payoutAccount()]),
      'GET /api/admin/auth/session': () => ({ body: staffSession('reviewer', { stepUpUntil: stepped ? inFuture() : null }) }),
      'POST /api/admin/auth/reauth': () => {
        stepped = true;
        return ok;
      },
      'POST /api/admin/payout-accounts/ba_1/approve': ok,
    });
    renderApp('/admin/payout-accounts');
    await userEvent.click(await screen.findByRole('button', { name: 'Approve account Tron (TRC20) · TXyz12…9aBc' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve this payout wallet?' });
    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve wallet' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/admin/payout-accounts/ba_1/approve')).toBe(true));
    expect(await screen.findByText('Payout wallet approved')).toBeInTheDocument();
  });

  it('reject needs a reason', async () => {
    const m = mockStaffApi({
      ...as('reviewer', { stepUpUntil: inFuture() }),
      ...list([payoutAccount()]),
      'POST /api/admin/payout-accounts/ba_1/reject': ok,
    });
    renderApp('/admin/payout-accounts');
    await userEvent.click(await screen.findByRole('button', { name: 'Reject account Tron (TRC20) · TXyz12…9aBc' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject this payout wallet?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject wallet' }));
    expect(await within(dialog).findByText('Give the merchant a reason')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'The address is not yours.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject wallet' }));
    await waitFor(() => expect(m.calls.find((c) => c.url.endsWith('/reject'))?.body).toEqual({ reason: 'The address is not yours.' }));
  });

  it('approve is disabled, with the reason, while the merchant is not verified', async () => {
    mockStaffApi({ ...as('reviewer'), ...list([payoutAccount({ kycStatus: 'pending_review' })]) });
    renderApp('/admin/payout-accounts');
    const approve = await screen.findByRole('button', { name: 'Approve account Tron (TRC20) · TXyz12…9aBc' });
    expect(approve).toBeDisabled();
    expect(screen.getByLabelText(/identity verification is pending review/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject account Tron (TRC20) · TXyz12…9aBc' })).toBeEnabled();
  });

  it('support can read but not decide', async () => {
    mockStaffApi({ ...as('support'), ...list([payoutAccount()]) });
    renderApp('/admin/payout-accounts');
    await screen.findByText('Main wallet');
    expect(screen.queryByRole('button', { name: /Approve account/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject account/ })).not.toBeInTheDocument();
  });

  it('decided accounts show who decided and why', async () => {
    mockStaffApi({
      ...as('reviewer'),
      ...list([
        payoutAccount({
          status: 'rejected',
          reviewedBy: 'Sam Reviewer',
          reviewedAt: '2026-04-05T10:00:00.000Z',
          rejectionReason: 'Name mismatch',
        }),
      ]),
    });
    renderApp('/admin/payout-accounts');
    await userEvent.click(await screen.findByRole('tab', { name: 'Rejected' }));
    const table = await screen.findByRole('table', { name: /Payout wallets: rejected/ });
    expect(await within(table).findByText('Sam Reviewer')).toBeInTheDocument();
    expect(within(table).getByText('Name mismatch')).toBeInTheDocument();
  });
});

describe('team', () => {
  it('lists members; you cannot disable yourself; disabling needs a code and a confirmation', async () => {
    let disabled = false;
    const m = mockStaffApi({
      ...as('admin', { stepUpUntil: inFuture() }),
      'GET /api/admin/staff/invites': { body: { data: [] } },
      'GET /api/admin/staff': () => ({
        body: {
          data: [
            staffMember({ id: 'stf_1', email: 'sam@cash.ew', name: 'Sam Reviewer', role: 'admin', permissions: [...STAFF_PERMISSIONS] }),
            staffMember({ disabledAt: disabled ? '2026-04-06T10:00:00.000Z' : null }),
          ],
        },
      }),
      'POST /api/admin/staff/stf_2/disable': () => {
        disabled = true;
        return ok;
      },
    });
    renderApp('/admin/team');
    expect(await screen.findByText('Lee Support')).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disable Sam Reviewer' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Disable Lee Support' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disable this member?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disable member' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/admin/staff/stf_2/disable')).toBe(true));
    expect(await screen.findByText('Member disabled')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Enable Lee Support' })).toBeInTheDocument();
  });

  it('is refused for a reviewer', async () => {
    mockStaffApi({ ...as('reviewer') });
    renderApp('/admin/team');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
  });
});

describe('unknown console pages', () => {
  it('shows a not-found page inside the shell', async () => {
    mockStaffApi({ ...as('admin') });
    renderApp('/admin/nothing-here');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Staff console' })).toBeInTheDocument();
  });
});
