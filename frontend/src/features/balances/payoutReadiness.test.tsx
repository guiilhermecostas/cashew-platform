import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { PayoutDto, PayoutReadinessDto, PayoutRequirementId } from '@cashew/shared';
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
  amount: 2000,
  status: 'pending',
  destination: 'Account •••• 6789',
  arrivalDate: '2026-01-05T00:00:00.000Z',
  createdAt: '2026-01-03T00:00:00.000Z',
  failureReason: null,
};

type Unmet = Partial<Record<PayoutRequirementId, true>> & { bank?: 'in_review' | 'rejected' };
const readiness = (mode: 'test' | 'live', unmet: Unmet = {}): PayoutReadinessDto => {
  const live = mode === 'live';
  const ids: PayoutRequirementId[] = ['identity', 'two_step', 'bank_account'];
  const requirements = ids.map((id) => ({ id, required: live, met: !live || !unmet[id] }));
  return {
    mode,
    currency: 'USD',
    canPayout: requirements.every((r) => r.met),
    requirements,
    bankAccount:
      live && !unmet.bank_account
        ? { id: 'bank_1', label: 'Account •••• 6789', status: 'approved', rejectionReason: null }
        : live && unmet.bank
          ? {
              id: 'bank_1',
              label: 'Account •••• 6789',
              status: unmet.bank,
              rejectionReason: unmet.bank === 'rejected' ? 'The holder name does not match' : null,
            }
          : null,
  };
};

interface Setup {
  mode?: 'test' | 'live';
  /** Read on every readiness request, so a test can "fix" something between two opens of the dialog. */
  unmet?: () => Unmet;
  readinessStatus?: () => number;
  post?: (attempt: number) => { status: number; body: unknown };
  sessionOver?: Parameters<typeof session>[0];
}
function setup(o: Setup = {}) {
  const mode = o.mode ?? 'live';
  localStorage.setItem('cw.mode', mode);
  let attempts = 0;
  const api = mockApi((url, init) => {
    if (url === '/api/auth/session')
      return { body: session(o.sessionOver ?? {}, mode === 'live' ? { kycStatus: 'approved', liveEnabled: true } : {}) };
    if (url.startsWith('/api/balances'))
      return {
        body: {
          mode,
          settlementDays: 2,
          balances: [
            { currency: 'USD', available: 10_000, pending: 0 },
            { currency: 'EUR', available: 0, pending: 0 },
          ],
        },
      };
    if (url.startsWith('/api/payouts/readiness')) {
      const status = o.readinessStatus?.() ?? 200;
      if (status !== 200) return { status, body: { error: { code: 'internal_error', message: 'Boom' } } };
      return { body: readiness(mode, o.unmet?.() ?? {}) };
    }
    if (url.startsWith('/api/payouts?')) return { body: { data: [], nextCursor: null } };
    if (url === '/api/payouts' && init.method === 'POST') return o.post ? o.post(++attempts) : { status: 201, body: payout };
    if (url === '/api/auth/reauth') return { body: { ok: true } };
    if (url === '/api/kyc') return { body: kycState({ status: 'approved' }) };
    if (url === '/api/payout-accounts') return { body: { data: [] } };
    return undefined;
  });
  return api;
}
const readinessCalls = (api: ReturnType<typeof setup>) => api.calls.filter((c) => c.url.startsWith('/api/payouts/readiness'));
async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  const cards = await screen.findAllByRole('article');
  await user.click(within(cards[0]!).getByRole('button', { name: 'Create payout' }));
  return screen.findByRole('dialog', { name: 'Create USD payout' });
}
const submit = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Create payout' });

describe('create payout dialog: live-mode checklist', () => {
  it('asks the server first: two unmet items, each with a precise link, and a disabled submit that says why', async () => {
    const user = userEvent.setup();
    const api = setup({ unmet: () => ({ two_step: true, bank_account: true }) });
    renderApp('/balances');
    const dialog = await openDialog(user);

    const list = await within(dialog).findByRole('list', { name: 'Live payout requirements' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Done: Identity verified',
      'Needed: Turn on two-factor authenticationTurn on',
      'Needed: Add a USD payout accountAdd payout account',
    ]);
    expect(within(items[1]!).getByRole('link', { name: 'Turn on' })).toHaveAttribute('href', '/settings?tab=security');
    expect(within(items[2]!).getByRole('link', { name: 'Add payout account' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(within(items[0]!).queryByRole('link')).not.toBeInTheDocument();
    // the link is described by the line it belongs to (a11y: "Turn on" alone would mean nothing)
    expect(within(items[1]!).getByRole('link')).toHaveAccessibleDescription(/Turn on two-factor authentication/);
    expect(within(dialog).getByRole('heading', { name: 'Before you can send a live payout' })).toBeInTheDocument();

    expect(submit(dialog)).toBeDisabled();
    expect(submit(dialog)).toHaveAccessibleDescription('Complete the 2 steps above to create a live payout.');
    expect(readinessCalls(api).map((c) => c.url)).toEqual(['/api/payouts/readiness?mode=live&currency=USD']);

    // typing a valid amount does not unlock it, and nothing is sent
    await user.type(within(dialog).getByLabelText(/Amount/), '20');
    await user.click(submit(dialog));
    expect(api.calls.some((c) => c.url === '/api/payouts' && c.method === 'POST')).toBe(false);
  });

  it('one unmet item: singular wording', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ bank_account: true }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(await within(dialog).findByText('Complete the step above to create a live payout.')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('link')).toHaveLength(1);
  });

  it('identity unmet points to the verification wizard', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ identity: true }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(await within(dialog).findByRole('link', { name: 'Verify identity' })).toHaveAttribute('href', '/onboarding');
  });

  it('a payout account that is in review is not "missing": it says so, links to the status and explains the disabled submit', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ bank_account: true, bank: 'in_review' }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    const list = await within(dialog).findByRole('list', { name: 'Live payout requirements' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toContain('Needed: Your USD payout account is in reviewView status');
    expect(within(list).getByRole('link', { name: 'View status' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(within(dialog).queryByText('Add a USD payout account')).not.toBeInTheDocument();
    expect(submit(dialog)).toBeDisabled();
    expect(submit(dialog)).toHaveAccessibleDescription('Live USD payouts unlock once your payout account is approved. We will email you.');
  });

  it('a rejected payout account shows the reason and lets the user add a new one', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ bank_account: true, bank: 'rejected' }) });
    renderApp('/balances');
    const dialog = await openDialog(user);
    const list = await within(dialog).findByRole('list', { name: 'Live payout requirements' });
    expect(within(list).getByText('Your USD payout account was not approved', { exact: false })).toBeInTheDocument();
    expect(within(list).getByText('The holder name does not match')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'Add payout account' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(submit(dialog)).toBeDisabled();
  });

  it('everything met: a green checklist, the masked destination, an enabled submit and a successful payout', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/balances');
    const dialog = await openDialog(user);
    const list = await within(dialog).findByRole('list', { name: 'Live payout requirements' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Done: Identity verified', 'Done: Two-factor authentication is on', 'Done: USD payout account · Account •••• 6789']);
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Ready for a live payout' })).toBeInTheDocument();
    expect(within(dialog).getByText(/go to your USD payout account \(Account •••• 6789\) and arrive about 2 days/)).toBeInTheDocument();
    expect(submit(dialog)).toBeEnabled();
    await user.type(within(dialog).getByLabelText(/Amount/), '20.00');
    await user.click(submit(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find((c) => c.url === '/api/payouts' && c.method === 'POST')!.body).toEqual({
      mode: 'live',
      currency: 'USD',
      amount: 2000,
    });
  });

  it('keeps the password re-confirmation and retries the same payout', async () => {
    const user = userEvent.setup();
    const api = setup({
      post: (n) =>
        n === 1 ? { status: 403, body: { error: { code: 'recent_auth_required', message: 'Confirm.' } } } : { status: 201, body: payout },
    });
    renderApp('/balances');
    const dialog = await openDialog(user);
    await within(dialog).findByRole('list', { name: 'Live payout requirements' });
    await user.type(within(dialog).getByLabelText(/Amount/), '20');
    await user.click(submit(dialog));
    const reauth = await screen.findByRole('dialog', { name: "Confirm it's you" });
    await user.type(within(reauth).getByLabelText('Password'), 'a-long-password-123');
    await user.click(within(reauth).getByRole('button', { name: 'Confirm password' }));
    await waitFor(() => expect(api.calls.filter((c) => c.url === '/api/payouts' && c.method === 'POST')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('is refreshed when the user comes back after fixing something (reopening the dialog, or returning to the tab)', async () => {
    const user = userEvent.setup();
    let unmet: Unmet = { two_step: true, bank_account: true };
    const api = setup({ unmet: () => unmet });
    renderApp('/balances');
    let dialog = await openDialog(user);
    expect(await within(dialog).findAllByRole('link')).toHaveLength(2);
    expect(submit(dialog)).toBeDisabled();

    // fixed in another tab: coming back to this one re-checks
    unmet = { bank_account: true };
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(within(dialog).getAllByRole('link')).toHaveLength(1));
    expect(within(dialog).getByRole('link', { name: 'Add payout account' })).toBeInTheDocument();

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
    expect(await within(dialog).findByText(/could not check your payout requirements/i, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(submit(dialog)).toBeEnabled();
    expect(within(dialog).queryByRole('list', { name: 'Live payout requirements' })).not.toBeInTheDocument();
    status = 200;
    await user.click(within(dialog).getByRole('button', { name: 'Check again' }));
    expect(await within(dialog).findByRole('list', { name: 'Live payout requirements' })).toBeInTheDocument();
    expect(readinessCalls(api).length).toBeGreaterThanOrEqual(2);
  });
});

describe('create payout dialog: API errors still land in the right place', () => {
  const cases: Array<[string, number, string, string, string, string]> = [
    ['two-factor authentication', 403, 'forbidden', 'MFA required', 'Open security settings', '/settings?tab=security'],
    ['payout account', 409, 'conflict', 'Add a USD payout account', 'Add payout account', '/settings?tab=payouts'],
    ['identity', 403, 'live_mode_unavailable', 'Live mode unlocks', 'Verify identity', '/onboarding'],
  ];
  it.each(cases)(
    '%s: banner with a link to the same place as the checklist, and the checklist is refreshed',
    async (_n, status, code, message, label, href) => {
      const user = userEvent.setup();
      const api = setup({ post: () => ({ status, body: { error: { code, message } } }) }); // readiness said "ready", the server disagrees
      renderApp('/balances');
      const dialog = await openDialog(user);
      await within(dialog).findByRole('list', { name: 'Live payout requirements' });
      const before = readinessCalls(api).length;
      await user.type(within(dialog).getByLabelText(/Amount/), '10');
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
    await within(dialog).findByRole('list', { name: 'Live payout requirements' });
    await user.type(within(dialog).getByLabelText(/Amount/), '10');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(/balance changed/i)).toBeInTheDocument();
  });
});

describe('create payout dialog: test mode is frictionless', () => {
  it('no checklist, no readiness request, a plain note about the simulated test bank, and the payout works', async () => {
    const user = userEvent.setup();
    const api = setup({
      mode: 'test',
      post: () => ({ status: 201, body: { ...payout, mode: 'test', destination: 'Test bank •••• 6789' } }),
    });
    renderApp('/balances');
    const dialog = await openDialog(user);
    expect(within(dialog).getByText(/simulated test bank and no real money moves/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('list')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Before you can send/)).not.toBeInTheDocument();
    expect(submit(dialog)).toBeEnabled();
    await user.type(within(dialog).getByLabelText(/Amount/), '20');
    await user.click(submit(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(readinessCalls(api)).toHaveLength(0);
    expect(api.calls.find((c) => c.url === '/api/payouts' && c.method === 'POST')!.body).toEqual({
      mode: 'test',
      currency: 'USD',
      amount: 2000,
    });
  });
});

describe('deep links', () => {
  it('"Add payout account" in the checklist lands on Settings > Payouts, not on the verification page', async () => {
    const user = userEvent.setup();
    setup({ unmet: () => ({ bank_account: true }) });
    const { router } = renderApp('/balances');
    const dialog = await openDialog(user);
    await user.click(await within(dialog).findByRole('link', { name: 'Add payout account' }));
    expect(await screen.findByRole('tab', { name: 'Payouts', selected: true })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe('/settings?tab=payouts');
    expect(await screen.findByText('No USD payout account yet.')).toBeInTheDocument();
  });
});
