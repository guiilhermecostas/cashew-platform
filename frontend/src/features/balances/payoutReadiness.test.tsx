import { act, configure, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import {
  IDEMPOTENCY_KEY_PATTERN,
  type PayoutAccountDto,
  type PayoutDto,
  type PayoutReadinessDto,
  type PayoutRequirementId,
  type WithdrawalTerms,
} from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, session } from '../../test/helpers';

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 6000 });
let consoleError: MockInstance;
beforeEach(() => {
  localStorage.clear();
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  // a11y / React hygiene: none of these flows may log an error or warning (act, keys, invalid DOM nesting, label problems…)
  const logged = consoleError.mock.calls.map((c) => String(c[0]).slice(0, 200));
  consoleError.mockRestore();
  vi.unstubAllGlobals();
  localStorage.clear();
  expect(logged).toEqual([]);
});

const payout: PayoutDto = {
  id: 'po_1',
  mode: 'live',
  currency: 'USD',
  amount: 10_000,
  status: 'pending',
  destination: 'Tron (TRC20) · TXyz12…9aBc',
  network: 'tron',
  fee: 500,
  usdtAmount: 9_500,
  exchangeRate: null,
  txHash: null,
  createdAt: '2026-01-03T00:00:00.000Z',
  failureReason: null,
};

const terms = (over: Partial<WithdrawalTerms> = {}): WithdrawalTerms => ({
  feeUsd: 500,
  minUsd: 10_000,
  minEur: 10_000,
  minBrl: 10_000,
  eurUsdRatePpm: 1_085_000,
  brlUsdRatePpm: 180_000,
  rateUpdatedAt: '2026-01-01T00:00:00.000Z',
  maxWithdrawalUsd: 5_000_000,
  maxDailyUsd: 10_000_000,
  walletCooloffHours: 24,
  pausedUntil: null,
  ...over,
});

const wallet = (status: PayoutAccountDto['status'], rejectionReason: string | null = null): PayoutAccountDto => ({
  id: 'bank_1',
  network: 'tron',
  name: 'Main wallet',
  label: 'Tron (TRC20) · TXyz12…9aBc',
  status,
  rejectionReason,
  createdAt: '2026-01-01T00:00:00.000Z',
});

type Unmet = Partial<Record<PayoutRequirementId, true>> & { wallet?: 'in_review' | 'rejected' };
const readiness = (mode: 'test' | 'live', unmet: Unmet = {}): PayoutReadinessDto => {
  const live = mode === 'live';
  const ids: PayoutRequirementId[] = ['identity', 'two_step', 'payout_account'];
  const requirements = ids.map((id) => ({ id, required: live, met: !live || !unmet[id] }));
  return {
    mode,
    canPayout: requirements.every((r) => r.met),
    requirements,
    payoutAccounts: !live
      ? []
      : !unmet.payout_account
        ? [wallet('approved')]
        : unmet.wallet
          ? [wallet(unmet.wallet, unmet.wallet === 'rejected' ? 'The address is not yours' : null)]
          : [],
  };
};

interface Setup {
  mode?: 'test' | 'live';
  /** Read on every readiness request, so a test can "fix" something between two opens of the dialog. */
  unmet?: () => Unmet;
  readinessStatus?: () => number;
  post?: (attempt: number) => { status: number; body: unknown };
  cancel?: (attempt: number) => { status: number; body: unknown };
  terms?: Partial<WithdrawalTerms>;
  payouts?: PayoutDto[];
  available?: { USD: number; EUR: number; BRL?: number };
  /** Staff asked for a new face verification: money cannot leave (ADR-0036). */
  faceCheck?: boolean;
}
function setup(o: Setup = {}) {
  const mode = o.mode ?? 'live';
  localStorage.setItem('cw.mode', mode);
  let attempts = 0;
  let cancels = 0;
  const available = o.available ?? { USD: 50_000, EUR: 0 };
  return mockApi((url, init) => {
    if (url === '/api/auth/session')
      return {
        body: session(
          {},
          { ...(mode === 'live' ? { kycStatus: 'approved' as const, liveEnabled: true } : {}), faceCheckPending: !!o.faceCheck },
        ),
      };
    if (url.startsWith('/api/balances'))
      return {
        body: {
          mode,
          settlementDays: 2,
          balances: [
            { currency: 'USD', available: available.USD, pending: 0 },
            { currency: 'EUR', available: available.EUR, pending: 0 },
            { currency: 'BRL', available: available.BRL ?? 0, pending: 0 },
          ],
        },
      };
    if (url === '/api/payouts/terms') return { body: terms(o.terms) };
    if (url.startsWith('/api/payouts/readiness')) {
      const status = o.readinessStatus?.() ?? 200;
      if (status !== 200) return { status, body: { error: { code: 'internal_error', message: 'Boom' } } };
      return { body: readiness(mode, o.unmet?.() ?? {}) };
    }
    if (url.startsWith('/api/payouts?')) return { body: { data: o.payouts ?? [], nextCursor: null } };
    if (url === '/api/payouts' && init.method === 'POST') return o.post ? o.post(++attempts) : { status: 201, body: payout };
    if (/^\/api\/payouts\/[^/]+\/cancel$/.test(url) && init.method === 'POST')
      return o.cancel ? o.cancel(++cancels) : { status: 200, body: { ...payout, status: 'canceled' } };
    if (url === '/api/auth/reauth') return { body: { ok: true } };
    if (url === '/api/kyc') return { body: kycState({ status: 'approved' }) };
    if (url === '/api/payout-accounts') return { body: { data: [] } };
    return undefined;
  });
}
const readinessCalls = (api: ReturnType<typeof setup>) => api.calls.filter((c) => c.url.startsWith('/api/payouts/readiness'));
const posts = (api: ReturnType<typeof setup>) => api.calls.filter((c) => c.url === '/api/payouts' && c.method === 'POST');

async function openDialog(user: ReturnType<typeof userEvent.setup>, currency: 'USD' | 'EUR' | 'BRL' = 'USD') {
  const cards = await screen.findAllByRole('article');
  const card = cards[{ USD: 0, EUR: 1, BRL: 2 }[currency]]!;
  const button = within(card).getByRole('button', { name: 'Withdraw' });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  return screen.findByRole('dialog', { name: `Withdraw ${currency} in USDT` });
}
const submit = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Request withdrawal' });
const listName = 'Live withdrawal requirements';
/** Waits for the fee terms (the submit button stays disabled until they arrive). */
const ready = (dialog: HTMLElement) => waitFor(() => expect(within(dialog).getByText(/Minimum:/)).toBeInTheDocument());

describe('withdraw dialog: a face verification is owed (ADR-0036)', () => {
  it('the submit is disabled and the dialog says why; nothing is sent', async () => {
    const user = userEvent.setup();
    const api = setup({ faceCheck: true });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(within(dialog).getByText('Withdrawals are paused until you finish the face verification we e-mailed you.')).toBeInTheDocument();
    expect(submit(dialog)).toBeDisabled();
    expect(posts(api)).toHaveLength(0);
  });
});

describe('withdraw dialog: live-mode checklist', () => {
  it('asks the server first: two unmet items, each with a precise link, and a disabled submit that says why', async () => {
    const user = userEvent.setup();
    const api = setup({ unmet: () => ({ two_step: true, payout_account: true }) });
    renderApp('/balances');
    const dialog = await openDialog(user);

    const list = await within(dialog).findByRole('list', { name: listName });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Done: Identity verified',
      'Needed: Turn on two-factor authenticationTurn on',
      'Needed: Add a payout walletAdd wallet',
    ]);
    expect(within(items[1]!).getByRole('link', { name: 'Turn on' })).toHaveAttribute('href', '/settings?tab=security');
    expect(within(items[2]!).getByRole('link', { name: 'Add wallet' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(within(items[0]!).queryByRole('link')).not.toBeInTheDocument();
    // the link is described by the line it belongs to (a11y: "Turn on" alone would mean nothing)
    expect(within(items[1]!).getByRole('link')).toHaveAccessibleDescription(/Turn on two-factor authentication/);
    expect(within(dialog).getByRole('heading', { name: 'Before you can withdraw in live mode' })).toBeInTheDocument();

    expect(submit(dialog)).toBeDisabled();
    expect(submit(dialog)).toHaveAccessibleDescription('Complete the 2 steps above to withdraw in live mode.');
    expect(readinessCalls(api).map((c) => c.url)).toEqual(['/api/payouts/readiness?mode=live']);

    // typing a valid amount does not unlock it, and nothing is sent
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.click(submit(dialog));
    expect(posts(api)).toHaveLength(0);
  });

  it('one unmet item: singular wording', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ payout_account: true }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(await within(dialog).findByText('Complete the step above to withdraw in live mode.')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('link')).toHaveLength(1);
  });

  it('identity unmet points to the verification wizard', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ identity: true }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(await within(dialog).findByRole('link', { name: 'Verify identity' })).toHaveAttribute('href', '/onboarding');
  });

  it('a wallet in review is not "missing": it says so, links to the status and explains the disabled submit', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ payout_account: true, wallet: 'in_review' }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    const list = await within(dialog).findByRole('list', { name: listName });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toContain('Needed: Your wallet is in reviewView status');
    expect(within(list).getByRole('link', { name: 'View status' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(within(dialog).queryByText('Add a payout wallet')).not.toBeInTheDocument();
    expect(submit(dialog)).toBeDisabled();
    expect(submit(dialog)).toHaveAccessibleDescription('Live withdrawals unlock once your wallet is approved. We will email you.');
  });

  it('a rejected wallet shows the reason and lets the user add a new one', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ payout_account: true, wallet: 'rejected' }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    const list = await within(dialog).findByRole('list', { name: listName });
    expect(within(list).getByText('Your wallet was not approved', { exact: false })).toBeInTheDocument();
    expect(within(list).getByText('The address is not yours')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'Add wallet' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(submit(dialog)).toBeDisabled();
  });

  it('withdrawals paused after a password or two-step change: says until when and blocks the submit', async () => {
    const user = userEvent.setup();
    setup({ terms: { pausedUntil: '2099-01-01T12:00:00.000Z' } });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(await within(dialog).findByText(/Withdrawals are paused until/)).toBeInTheDocument();
    expect(submit(dialog)).toBeDisabled();
  });

  it('is refreshed when the user comes back after fixing something (reopening the dialog, or returning to the tab)', async () => {
    const user = userEvent.setup();
    let unmet: Unmet = { two_step: true, payout_account: true };
    const api = setup({ unmet: () => unmet });
    renderApp('/balances');
    let dialog = await openDialog(user);
    expect(await within(dialog).findAllByRole('link')).toHaveLength(2);
    expect(submit(dialog)).toBeDisabled();

    // fixed in another tab: coming back to this one re-checks
    unmet = { payout_account: true };
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(within(dialog).getAllByRole('link')).toHaveLength(1));
    expect(within(dialog).getByRole('link', { name: 'Add wallet' })).toBeInTheDocument();

    // fixed by the deep link (the page was left and the dialog reopened later): never a stale answer
    unmet = {};
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    dialog = await openDialog(user);
    await waitFor(() => expect(submit(dialog)).toBeEnabled());
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(readinessCalls(api).length).toBeGreaterThanOrEqual(3);
  });

  it('if the check itself fails the dialog stays usable (the server re-checks on submit) and can retry', async () => {
    const user = userEvent.setup();
    let status = 500;
    const api = setup({ readinessStatus: () => status });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(
      await within(dialog).findByText(/could not check your withdrawal requirements/i, undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(submit(dialog)).toBeEnabled();
    expect(within(dialog).queryByRole('list', { name: listName })).not.toBeInTheDocument();
    status = 200;
    await user.click(within(dialog).getByRole('button', { name: 'Check again' }));
    expect(await within(dialog).findByRole('list', { name: listName })).toBeInTheDocument();
    expect(readinessCalls(api).length).toBeGreaterThanOrEqual(2);
  });
});

describe('withdraw dialog: the withdrawal itself', () => {
  it('everything met: a green checklist, the fee and what is received BEFORE confirming, then a request with the wallet, code, quote and an idempotency key', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/balances');
    const dialog = await openDialog(user);
    const list = await within(dialog).findByRole('list', { name: listName });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Done: Identity verified', 'Done: Two-factor authentication is on', 'Done: Approved wallet · Tron (TRC20) · TXyz12…9aBc']);
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Ready for a live withdrawal' })).toBeInTheDocument();
    await ready(dialog);
    expect(within(dialog).getByText('US$100.00', { selector: 'b' })).toBeInTheDocument(); // the minimum
    expect(submit(dialog)).toBeEnabled();

    await user.type(within(dialog).getByLabelText(/Amount/), '100.00');
    const summary = within(dialog).getByLabelText('What you will receive');
    expect(summary).toHaveTextContent('Fee− US$5.00');
    expect(summary).toHaveTextContent('You receive95.00 USDT');
    expect(within(dialog).queryByText(/Exchange rate/)).not.toBeInTheDocument(); // US dollars convert 1:1

    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const sent = posts(api);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({
      mode: 'live',
      currency: 'USD',
      amount: 10_000,
      payoutAccountId: 'bank_1',
      totpCode: '123456',
      expectedUsdtAmount: 9_500,
    });
    expect(sent[0]!.headers['idempotency-key']).toMatch(IDEMPOTENCY_KEY_PATTERN);
  });

  it('refuses an amount below the minimum before any request, naming the minimum of the balance currency', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    await user.type(within(dialog).getByLabelText(/Amount/), '99.99');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText('The minimum withdrawal is US$100.00.')).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);
    // exactly the minimum is accepted
    await user.clear(within(dialog).getByLabelText(/Amount/));
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.click(submit(dialog));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
  });

  it('follows the minimum the platform sets', async () => {
    const user = userEvent.setup();
    const api = setup({ terms: { minUsd: 25_000 } });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    await user.type(within(dialog).getByLabelText(/Amount/), '200');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText('The minimum withdrawal is US$250.00.')).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);
  });

  it('asks for the authenticator code and the wallet before anything is sent', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app.')).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);
  });

  it('a EUR balance shows the rate, its value in dollars, the fee and the USDT received; with no rate set it says it cannot be withdrawn', async () => {
    const user = userEvent.setup();
    setup({ available: { USD: 0, EUR: 50_000 } });
    renderApp('/balances');
    let dialog = await openDialog(user, 'EUR');
    await ready(dialog);
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    const summary = within(dialog).getByLabelText('What you will receive');
    expect(summary).toHaveTextContent('Exchange rate1 EUR = 1.0850 USD');
    expect(summary).toHaveTextContent('Value in US dollarsUS$108.50');
    expect(summary).toHaveTextContent('Fee− US$5.00');
    expect(summary).toHaveTextContent('You receive103.50 USDT');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    vi.unstubAllGlobals();

    setup({ available: { USD: 0, EUR: 50_000 }, terms: { eurUsdRatePpm: null, rateUpdatedAt: null } });
    dialog = await openDialog(user, 'EUR');
    await ready(dialog);
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    expect(await within(dialog).findByText(/exchange rate has not been set/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('What you will receive')).not.toBeInTheDocument();
  });

  it('a BRL balance shows ITS rate (not the euro one), its value in dollars, the fee and the USDT received; with no BRL rate it says so even when the EUR rate is set', async () => {
    const user = userEvent.setup();
    setup({ available: { USD: 0, EUR: 0, BRL: 50_000 } });
    renderApp('/balances');
    let dialog = await openDialog(user, 'BRL');
    await ready(dialog);
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    const summary = within(dialog).getByLabelText('What you will receive');
    expect(summary).toHaveTextContent('Exchange rate1 BRL = 0.1800 USD');
    expect(summary).toHaveTextContent('Value in US dollarsUS$18.00');
    expect(summary).toHaveTextContent('Fee− US$5.00');
    expect(summary).toHaveTextContent('You receive13.00 USDT');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    vi.unstubAllGlobals();

    setup({ available: { USD: 0, EUR: 0, BRL: 50_000 }, terms: { brlUsdRatePpm: null, rateUpdatedAt: null } });
    dialog = await openDialog(user, 'BRL');
    await ready(dialog);
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    expect(await within(dialog).findByText(/BRL balances cannot be withdrawn yet: the exchange rate has not been set/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('What you will receive')).not.toBeInTheDocument();
  });

  it('the BRL card is always there: empty before the first Pix payment, with the amount once there is BRL money', async () => {
    setup({ available: { USD: 1_000, EUR: 0, BRL: 0 } });
    renderApp('/balances');
    expect(await screen.findByRole('article', { name: 'USD balance' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'EUR balance' })).toBeInTheDocument();
    expect(await screen.findByRole('article', { name: 'BRL balance' })).toHaveTextContent('R$0.00');
    vi.unstubAllGlobals();
    cleanup(); // the first screen is gone before the second one is drawn

    setup({ available: { USD: 1_000, EUR: 0, BRL: 2_500 } });
    renderApp('/balances');
    const brl = await screen.findByRole('article', { name: 'BRL balance' });
    expect(brl).toHaveTextContent('Brazilian reais');
    expect(brl).toHaveTextContent('R$25.00');
  });

  it('keeps the password re-confirmation and retries the same withdrawal under the same idempotency key', async () => {
    const user = userEvent.setup();
    const api = setup({
      post: (n) =>
        n === 1 ? { status: 403, body: { error: { code: 'recent_auth_required', message: 'Confirm.' } } } : { status: 201, body: payout },
    });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    const reauth = await screen.findByRole('dialog', { name: "Confirm it's you" });
    await user.type(within(reauth).getByLabelText('Password'), 'a-long-password-123');
    await user.click(within(reauth).getByRole('button', { name: 'Confirm password' }));
    await waitFor(() => expect(posts(api)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [a, b] = posts(api);
    expect(a!.headers['idempotency-key']).toBe(b!.headers['idempotency-key']);
  });

  it('a wrong authenticator code is a field error and the single-use code box is cleared', async () => {
    const user = userEvent.setup();
    setup({ post: () => ({ status: 400, body: { error: { code: 'code_invalid', message: 'Wrong code' } } }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(/That code is not correct/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Authenticator code')).toHaveValue('');
  });
});

describe('withdraw dialog: API errors still land in the right place', () => {
  const cases: Array<[string, number, string, string, string, string]> = [
    ['two-factor authentication', 403, 'mfa_required', 'MFA required', 'Open security settings', '/settings?tab=security'],
    ['wallet', 409, 'conflict', 'Add a wallet', 'Add wallet', '/settings?tab=payouts'],
    ['identity', 403, 'live_mode_unavailable', 'Live mode unlocks', 'Verify identity', '/onboarding'],
  ];
  it.each(cases)(
    '%s: banner with a link to the same place as the checklist, and the checklist is refreshed',
    async (_n, status, code, message, label, href) => {
      const user = userEvent.setup();
      const api = setup({ post: () => ({ status, body: { error: { code, message } } }) }); // readiness said "ready", the server disagrees
      renderApp('/balances');
      const dialog = await openDialog(user);
      await ready(dialog);
      await within(dialog).findByRole('list', { name: listName });
      const before = readinessCalls(api).length;
      await user.type(within(dialog).getByLabelText(/Amount/), '100');
      await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
      await user.click(submit(dialog));
      const banner = await within(dialog).findByRole('alert');
      expect(within(banner).getByRole('link', { name: label })).toHaveAttribute('href', href);
      await waitFor(() => expect(readinessCalls(api).length).toBeGreaterThan(before));
    },
  );

  it('insufficient funds stays a field error', async () => {
    const user = userEvent.setup();
    setup({ post: () => ({ status: 409, body: { error: { code: 'insufficient_funds', message: 'Too low' } } }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(/balance changed/i)).toBeInTheDocument();
  });

  it('a changed fee or rate refreshes the terms and shows the server message', async () => {
    const user = userEvent.setup();
    const api = setup({
      post: () => ({
        status: 409,
        body: { error: { code: 'conflict', message: 'The fee or the exchange rate changed. Review the new amount.' } },
      }),
    });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    await within(dialog).findByRole('list', { name: listName });
    const before = api.calls.filter((c) => c.url === '/api/payouts/terms').length;
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(/fee or the exchange rate changed/)).toBeInTheDocument();
    await waitFor(() => expect(api.calls.filter((c) => c.url === '/api/payouts/terms').length).toBeGreaterThan(before));
  });
});

describe('withdraw dialog: test mode is frictionless', () => {
  it('no checklist, no readiness request, no authenticator code, a plain note that it is simulated, and the withdrawal works', async () => {
    const user = userEvent.setup();
    const api = setup({
      mode: 'test',
      post: () => ({ status: 201, body: { ...payout, mode: 'test', network: null, destination: 'Test wallet' } }),
    });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await ready(dialog);
    expect(within(dialog).getByText(/Simulated: nothing is sent/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('list')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Authenticator code')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Before you can/)).not.toBeInTheDocument();
    expect(submit(dialog)).toBeEnabled();
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.click(submit(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(readinessCalls(api)).toHaveLength(0);
    const sent = posts(api)[0]!;
    expect(sent.body).toEqual({ mode: 'test', currency: 'USD', amount: 10_000, expectedUsdtAmount: 9_500 });
    expect(sent.headers['idempotency-key']).toMatch(IDEMPOTENCY_KEY_PATTERN);
  });
});

describe('canceling a pending withdrawal', () => {
  it('live: asks for a fresh authenticator code, then cancels', async () => {
    const user = userEvent.setup();
    const api = setup({ payouts: [payout] });
    renderApp('/balances');
    await user.click(await screen.findByRole('button', { name: 'Cancel withdrawal of $100.00' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this withdrawal?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel withdrawal' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.url === '/api/payouts/po_1/cancel')).toBe(false);
    await user.type(within(dialog).getByLabelText('Authenticator code'), '654321');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel withdrawal' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cancel this withdrawal?' })).not.toBeInTheDocument());
    expect(api.calls.find((c) => c.url === '/api/payouts/po_1/cancel')!.body).toEqual({ totpCode: '654321' });
  });

  it('only a pending withdrawal can be canceled', async () => {
    setup({ payouts: [{ ...payout, status: 'in_transit' }] });
    renderApp('/balances');
    expect(await screen.findByText('In transit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel withdrawal of/ })).not.toBeInTheDocument();
  });

  it('test mode: only a confirmation, no code', async () => {
    const user = userEvent.setup();
    const api = setup({ mode: 'test', payouts: [{ ...payout, mode: 'test' }] });
    renderApp('/balances');
    await user.click(await screen.findByRole('button', { name: 'Cancel withdrawal of $100.00' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this withdrawal?' });
    expect(within(dialog).queryByLabelText('Authenticator code')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel withdrawal' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find((c) => c.url === '/api/payouts/po_1/cancel')!.body).toEqual({});
  });
});

describe('deep links', () => {
  it('"Add wallet" in the checklist lands on Settings > Payouts, not on the verification page', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ payout_account: true }) });
    const { router } = renderApp('/balances');
    const dialog = await openDialog(user);
    await user.click(await within(dialog).findByRole('link', { name: 'Add wallet' }));
    expect(await screen.findByRole('tab', { name: 'Payouts', selected: true })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe('/settings?tab=payouts');
    expect(await screen.findByText('No payout wallet yet.')).toBeInTheDocument();
  });
});

describe('withdrawals list: empty state', () => {
  it.each(['test', 'live'] as const)('in %s mode shows only the message: no icon above it', async (mode) => {
    setup({ mode, payouts: [] });
    renderApp('/balances');
    const title = await screen.findByText('No withdrawals yet');
    const empty = title.closest('.empty')!;
    expect(empty).toBeInTheDocument();
    expect(empty.querySelector('.empty-icon')).toBeNull();
    expect(empty.querySelector('svg')).toBeNull();
    expect(empty).toHaveTextContent(
      mode === 'live'
        ? 'Your USDT withdrawals will be listed here.'
        : 'Make a test withdrawal from your available balance to see how withdrawals progress.',
    );
  });
});
