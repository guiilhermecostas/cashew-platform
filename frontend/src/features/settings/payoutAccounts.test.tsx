import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { PayoutAccountDto, PayoutAccountRequestResponse, PayoutNetwork } from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, session } from '../../test/helpers';

// The page is a lazy chunk (it pulls in the phone-number library): load it once up front so the first test does not pay for it.
beforeAll(async () => {
  await import('./SettingsPage');
}, 120000);

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

let consoleError: MockInstance;
beforeEach(() => {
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

const EMAIL_CODE = '123456';
const TOTP_CODE = '654321';
const REQUEST_ID = 'req_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

const ADDRESS = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const LABEL = 'Tron (TRC20) · TR7NHq…Lj6t';
const ETH_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const ETH_LABEL = 'Ethereum (ERC20) · 0xdac1…1ec7';

const acct = (over: Partial<PayoutAccountDto> = {}): PayoutAccountDto => ({
  id: 'bank_1',
  network: 'tron',
  name: 'Main wallet',
  label: LABEL,
  status: 'in_review',
  rejectionReason: null,
  createdAt: '2026-01-02T12:00:00.000Z',
  ...over,
});
const reqResponse = (network: PayoutNetwork = 'tron', resendInSeconds = 0): PayoutAccountRequestResponse => ({
  requestId: REQUEST_ID,
  network,
  label: network === 'tron' ? LABEL : ETH_LABEL,
  emailMasked: 'a***@example.com',
  codeLength: 6,
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  resendAvailableAt: new Date(Date.now() + resendInSeconds * 1000).toISOString(),
});
const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });

interface Opts {
  accounts?: PayoutAccountDto[];
  mfa?: boolean;
  kyc?: 'approved' | 'in_progress';
  needReauth?: boolean;
  resendInSeconds?: number;
  confirmError?: ReturnType<typeof err>;
}
/** A small stateful fake of /api/payout-accounts. Valid codes: e-mail 123456, authenticator 654321. */
function fake(o: Opts = {}) {
  let accounts = o.accounts ?? [];
  let needReauth = o.needReauth ?? false;
  const kycStatus = o.kyc ?? 'approved';
  let lastRequestNetwork: PayoutNetwork = 'tron';
  const api = mockApi((url, init) => {
    const method = init.method ?? 'GET';
    if (url === '/api/auth/session')
      return { body: session({ mfaEnabled: o.mfa ?? true }, { kycStatus, liveEnabled: kycStatus === 'approved' }) };
    if (url === '/api/kyc')
      return {
        body: kycState({
          status: kycStatus,
          country: 'US',
          details: { businessType: 'individual', legalFirstName: 'Ada', legalLastName: 'Lovelace' },
        }),
      };
    if (url === '/api/payout-accounts' && method === 'GET') return { body: { data: accounts } };
    if (url === '/api/auth/reauth') {
      const { password } = JSON.parse(String(init.body)) as { password: string };
      if (password === 'wrong-password-123') return err(401, 'invalid_credentials', 'Wrong password');
      needReauth = false;
      return { body: { ok: true } };
    }
    if (url === '/api/payout-accounts/requests' && method === 'POST') {
      if (needReauth) return err(403, 'recent_auth_required', 'Confirm your password to continue.');
      const b = JSON.parse(String(init.body)) as { network: PayoutNetwork };
      lastRequestNetwork = b.network;
      return { status: 201, body: reqResponse(b.network, o.resendInSeconds ?? 30) };
    }
    if (url === `/api/payout-accounts/requests/${REQUEST_ID}/confirm`) {
      if (o.confirmError) return o.confirmError;
      const b = JSON.parse(String(init.body)) as { emailCode: string; totpCode: string };
      if (b.emailCode !== EMAIL_CODE || b.totpCode !== TOTP_CODE)
        return err(400, 'code_invalid', 'One of the codes is not correct. Check both and try again.');
      const created = acct({
        id: 'bank_new',
        network: lastRequestNetwork,
        label: lastRequestNetwork === 'tron' ? LABEL : ETH_LABEL,
        createdAt: '2026-02-03T12:00:00.000Z',
      });
      accounts = [...accounts, created];
      return { body: { ok: true, accountId: created.id, network: created.network, label: created.label } };
    }
    if (url === `/api/payout-accounts/requests/${REQUEST_ID}/resend`) return { body: reqResponse(lastRequestNetwork, 30) };
    if (url.startsWith('/api/payout-accounts/') && url.endsWith('/remove') && method === 'POST') {
      if (needReauth) return err(403, 'recent_auth_required', 'Confirm your password to continue.');
      const id = decodeURIComponent(url.split('/')[3]!);
      const target = accounts.find((a) => a.id === id)!;
      const b = JSON.parse(String(init.body)) as { totpCode?: string };
      if (target.status !== 'rejected' && b.totpCode !== TOTP_CODE) return err(400, 'code_invalid', 'That code is not correct.');
      accounts = accounts.filter((a) => a.id !== id);
      return { body: { data: accounts } };
    }
    if (url.startsWith('/api/account/activity')) return { body: { data: [] } };
    return undefined;
  });
  return api;
}
const calls = (api: ReturnType<typeof fake>, url: string) => api.calls.filter((c) => c.url === url && c.method === 'POST');
const panel = () => screen.findByRole('tabpanel');

async function fillWallet(dialog: HTMLElement, user: ReturnType<typeof userEvent.setup>, network: PayoutNetwork = 'tron') {
  await user.selectOptions(within(dialog).getByLabelText('Network'), network);
  await user.type(within(dialog).getByLabelText('Wallet address'), network === 'tron' ? ADDRESS : ETH_ADDRESS);
}
async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  const p = await panel();
  await user.click(await within(p).findByRole('button', { name: 'Add a wallet' }));
  return screen.findByRole('dialog', { name: 'Add a payout wallet' });
}
async function toConfirmStep(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await openAdd(user);
  await fillWallet(dialog, user);
  await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
  return screen.findByRole('dialog', { name: 'Confirm your payout wallet' });
}

describe('Settings > Payouts: the wallets', () => {
  it('is a tab, selected by ?tab=payouts, with a clear empty state and an add button', async () => {
    fake();
    renderApp('/settings?tab=payouts');
    expect(await screen.findByRole('tab', { name: 'Payouts', selected: true })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Profile', 'Security', 'Payouts', 'Team', 'Pricing', 'Activity']);
    const p = await panel();
    expect(await within(p).findByText('No payout wallet yet.')).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'Add a wallet' })).toBeEnabled();
    expect(within(p).getByText(/in USDT/i)).toBeInTheDocument();
  });

  it('without two-factor authentication the add button is disabled and a card sends the user to turn it on first', async () => {
    const user = userEvent.setup();
    fake({ mfa: false });
    const { router } = renderApp('/settings?tab=payouts');
    const p = await panel();
    const link = await within(p).findByRole('link', { name: 'Turn on two-step verification' });
    await within(p).findByText('No payout wallet yet.');
    expect(link).toHaveAttribute('href', '/settings?tab=security');
    expect(within(p).getByText('Turn on two-step verification first')).toBeInTheDocument();
    const add = within(p).getByRole('button', { name: 'Add a wallet' });
    expect(add).toBeDisabled();
    await user.click(add);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(link);
    expect(router.state.location.search).toBe('?tab=security');
  });

  it('before identity approval wallets are added during verification, not here', async () => {
    fake({ kyc: 'in_progress', accounts: [acct()] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    expect(await within(p).findByRole('link', { name: 'Continue verification' })).toHaveAttribute('href', '/onboarding');
    expect(within(p).queryByRole('button', { name: /Add a wallet|Remove/ })).not.toBeInTheDocument();
    expect(within(p).getByText(LABEL)).toBeInTheDocument();
  });

  it('shows the name, the network, the masked address, status badges and the rejection reason; a rejected wallet does not block a new one', async () => {
    fake({
      accounts: [
        acct({ id: 'bank_a', status: 'approved' }),
        acct({
          id: 'bank_b',
          network: 'ethereum',
          name: 'Treasury',
          label: ETH_LABEL,
          status: 'rejected',
          rejectionReason: 'The wallet owner does not match the business',
        }),
      ],
    });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    const list = await within(p).findByRole('list', { name: 'Saved wallets' });
    const [main, treasury] = within(list).getAllByRole('listitem');
    expect(within(main!).getByText('Main wallet')).toBeInTheDocument();
    expect(within(main!).getByText(LABEL)).toBeInTheDocument();
    expect(within(main!).getByText(/Tron · USDT/)).toBeInTheDocument();
    expect(within(main!).getByText('Approved')).toBeInTheDocument();
    expect(within(treasury!).getByText('Rejected')).toBeInTheDocument();
    expect(within(treasury!).getByText('Not approved: The wallet owner does not match the business')).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'Add a wallet' })).toBeEnabled();
    expect(document.body.textContent).not.toContain(ADDRESS); // never the full address
  });

  it('a wallet in review says so', async () => {
    fake({ accounts: [acct()] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    expect(await within(p).findByText('In review')).toBeInTheDocument();
  });

  it('allows five wallets at most: the add button is disabled and says why', async () => {
    fake({ accounts: [1, 2, 3, 4, 5].map((n) => acct({ id: `bank_${n}`, name: `Wallet ${n}`, status: 'approved' })) });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await within(p).findByRole('list', { name: 'Saved wallets' });
    expect(within(p).getByRole('button', { name: 'Add a wallet' })).toBeDisabled();
    expect(within(p).getByText(/You have 5 wallets/)).toBeInTheDocument();
  });

  it('shows a retry when the wallets cannot be loaded', async () => {
    const user = userEvent.setup();
    let fail = true;
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({ mfaEnabled: true }, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === '/api/kyc') return { body: kycState({ status: 'approved' }) };
      if (url === '/api/payout-accounts') return fail ? err(500, 'internal_error', 'Boom') : { body: { data: [acct()] } };
      return undefined;
    });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    expect(await within(p).findByText('We couldn’t load your wallets', undefined, { timeout: 8000 })).toBeInTheDocument();
    fail = false;
    await user.click(within(p).getByRole('button', { name: 'Try again' }));
    expect(await within(p).findByText(LABEL)).toBeInTheDocument();
  });
});

describe('adding a payout wallet: the wallet, then two codes, then review', () => {
  it('walks the three steps and ends with the wallet in review', async () => {
    const user = userEvent.setup();
    const api = fake();
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);

    // step 1: network, address, name (suggested from verification); the address is checked with the very same function as the API
    expect(within(dialog).getByLabelText('Wallet name')).toHaveValue('Ada’s wallet');
    expect(within(dialog).getByText(/cannot be recovered/)).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Network'), 'tron');
    await user.type(within(dialog).getByLabelText('Wallet address'), `${ADDRESS.slice(0, -1)}u`); // wrong checksum
    expect(await within(dialog).findByText(/not a valid Tron address/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(calls(api, '/api/payout-accounts/requests')).toHaveLength(0); // client-side check first
    await user.clear(within(dialog).getByLabelText('Wallet address'));
    await user.type(within(dialog).getByLabelText('Wallet address'), ADDRESS);
    expect(await within(dialog).findByText('Looks like a valid Tron address.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(calls(api, '/api/payout-accounts/requests')[0]!.body).toEqual({ network: 'tron', name: 'Ada’s wallet', address: ADDRESS });

    // step 2: both codes
    const confirm = await screen.findByRole('dialog', { name: 'Confirm your payout wallet' });
    expect(within(confirm).getByText('a***@example.com')).toBeInTheDocument();
    expect(within(confirm).getByText(LABEL)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(ADDRESS); // the address is gone from the page once the request is stored
    const email = within(confirm).getByLabelText('E-mail code');
    const totp = within(confirm).getByLabelText('Authenticator code');
    for (const input of [email, totp]) {
      expect(input).toHaveAttribute('autocomplete', 'one-time-code');
      expect(input).toHaveAttribute('inputmode', 'numeric');
      expect(input).toHaveAttribute('maxlength', '6');
    }
    await waitFor(() => expect(email).toHaveFocus());
    await user.click(within(confirm).getByRole('button', { name: 'Confirm and submit' }));
    expect(await within(confirm).findByText('Enter the 6-digit code from the e-mail')).toBeInTheDocument(); // nothing sent for an incomplete code
    expect(calls(api, `/api/payout-accounts/requests/${REQUEST_ID}/confirm`)).toHaveLength(0);

    await user.type(email, '000000');
    await user.type(totp, '000000');
    await user.click(within(confirm).getByRole('button', { name: 'Confirm and submit' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('One of the codes is not correct');
    expect(totp).toHaveValue(''); // an authenticator code is single-use
    await user.clear(email);
    await user.type(email, EMAIL_CODE);
    await user.type(totp, TOTP_CODE);
    await user.click(within(confirm).getByRole('button', { name: 'Confirm and submit' }));

    // step 3: submitted for review
    const done = await screen.findByRole('dialog', { name: 'Submitted for review' });
    expect(within(done).getByText(/manual check/)).toBeInTheDocument();
    expect(within(done).getByText(/in review/)).toBeInTheDocument();
    await user.click(within(done).getByRole('button', { name: 'Done' }));
    const p = await panel();
    expect(await within(p).findByText('In review')).toBeInTheDocument();
    expect(within(p).getByText(LABEL)).toBeInTheDocument();

    // nothing sensitive lingers in the browser
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(new RegExp(`${ADDRESS}|req_|123456|654321`));
    expect(window.location.href).not.toMatch(new RegExp(`req_|123456|${ADDRESS}`));
  });

  it('an Ethereum-family wallet is sent in its canonical lower-case form', async () => {
    const user = userEvent.setup();
    const api = fake();
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await fillWallet(dialog, user, 'ethereum');
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await screen.findByRole('dialog', { name: 'Confirm your payout wallet' });
    expect(calls(api, '/api/payout-accounts/requests')[0]!.body).toEqual({
      network: 'ethereum',
      name: 'Ada’s wallet',
      address: ETH_ADDRESS.toLowerCase(),
    });
  });

  it('asks for the password inside the same dialog when a recent confirmation is needed, keeps what was typed, then retries', async () => {
    const user = userEvent.setup();
    const api = fake({ needReauth: true });
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await fillWallet(dialog, user);
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));

    const pw = await within(dialog).findByLabelText('Password');
    expect(screen.getAllByRole('dialog')).toHaveLength(1); // one dialog at a time
    await user.type(pw, 'wrong-password-123');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm password' }));
    expect(await within(dialog).findByText('That password is not correct.')).toBeInTheDocument();
    expect(calls(api, '/api/payout-accounts/requests')).toHaveLength(1);

    await user.clear(pw);
    await user.type(pw, 'correct-horse-battery');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm password' }));
    await screen.findByRole('dialog', { name: 'Confirm your payout wallet' });
    const sent = calls(api, '/api/payout-accounts/requests');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toEqual(sent[0]!.body); // exactly what was typed
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('correct-horse');
  });

  it('cancelling the password step goes back to the form with the address still there', async () => {
    const user = userEvent.setup();
    fake({ needReauth: true });
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await fillWallet(dialog, user);
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await within(dialog).findByLabelText('Password');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByLabelText('Wallet address')).toHaveValue(ADDRESS);
  });

  it('resend: disabled during the cool-down with a countdown, then sends a new code', async () => {
    const user = userEvent.setup();
    const api = fake({ resendInSeconds: 30 });
    renderApp('/settings?tab=payouts');
    const confirm = await toConfirmStep(user);
    const resend = within(confirm).getByRole('button', { name: 'Send a new code' });
    expect(resend).toBeDisabled();
    expect(within(confirm).getByRole('status')).toHaveTextContent(/another code in \d+ s/);
    expect(calls(api, `/api/payout-accounts/requests/${REQUEST_ID}/resend`)).toHaveLength(0);
  });

  it('resend: once the cool-down is over it sends a new code and says so', async () => {
    const user = userEvent.setup();
    const api = fake({ resendInSeconds: -1 });
    renderApp('/settings?tab=payouts');
    const confirm = await toConfirmStep(user);
    await user.click(within(confirm).getByRole('button', { name: 'Send a new code' }));
    expect(await within(confirm).findByText(/A new code was sent/)).toBeInTheDocument();
    expect(calls(api, `/api/payout-accounts/requests/${REQUEST_ID}/resend`)).toHaveLength(1);
  });

  it('an expired or used-up request returns to step 1 with an explanation', async () => {
    const user = userEvent.setup();
    fake({ confirmError: err(410, 'request_expired', 'Too many incorrect codes. Please start again.') });
    renderApp('/settings?tab=payouts');
    const confirm = await toConfirmStep(user);
    await user.type(within(confirm).getByLabelText('E-mail code'), EMAIL_CODE);
    await user.type(within(confirm).getByLabelText('Authenticator code'), TOTP_CODE);
    await user.click(within(confirm).getByRole('button', { name: 'Confirm and submit' }));
    const back = await screen.findByRole('dialog', { name: 'Add a payout wallet' });
    expect(within(back).getByText('Too many incorrect codes. Please start again.')).toBeInTheDocument();
    expect(within(back).getByLabelText('Wallet address')).toHaveValue(''); // the address was cleared when the request was stored
  });

  it('a conflict from the server (the same wallet twice, or the limit) is shown on the form', async () => {
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({ mfaEnabled: true }, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === '/api/kyc') return { body: kycState({ status: 'approved', country: 'US' }) };
      if (url === '/api/payout-accounts' && (init.method ?? 'GET') === 'GET') return { body: { data: [] } };
      if (url === '/api/payout-accounts/requests')
        return err(409, 'payout_account_exists', 'This wallet is already registered on your account (in review or approved).');
      return undefined;
    });
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await fillWallet(dialog, user);
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText(/already registered on your account/)).toBeInTheDocument();
  });
});

describe('removing a payout account', () => {
  it('needs an authenticator code for an approved or in-review account', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct({ status: 'approved' })] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove wallet Main wallet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this payout wallet?' });
    expect(within(dialog).getByText(/Withdrawals already requested are not affected/)).toBeInTheDocument();
    const code = within(dialog).getByLabelText('Authenticator code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    await user.click(within(dialog).getByRole('button', { name: 'Remove wallet' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(calls(api, '/api/payout-accounts/bank_1/remove')).toHaveLength(0);
    await user.type(code, '000000');
    await user.click(within(dialog).getByRole('button', { name: 'Remove wallet' }));
    expect(await within(dialog).findByText(/That code is not correct/)).toBeInTheDocument();
    expect(code).toHaveValue('');
    await user.type(code, TOTP_CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Remove wallet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, '/api/payout-accounts/bank_1/remove').at(-1)!.body).toEqual({ totpCode: TOTP_CODE });
    expect(await within(p).findByText('No payout wallet yet.')).toBeInTheDocument();
    expect(await screen.findByText('Payout wallet removed')).toBeInTheDocument();
  });

  it('asks for the password in the same dialog when needed, then repeats the removal with the same code', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct()], needReauth: true });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove wallet Main wallet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this payout wallet?' });
    await user.type(within(dialog).getByLabelText('Authenticator code'), TOTP_CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Remove wallet' }));
    await user.type(await within(dialog).findByLabelText('Password'), 'correct-horse-battery');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm password' }));
    expect(await within(p).findByText('No payout wallet yet.')).toBeInTheDocument();
    const removes = calls(api, '/api/payout-accounts/bank_1/remove');
    expect(removes).toHaveLength(2);
    expect(removes[1]!.body).toEqual({ totpCode: TOTP_CODE });
  });

  it('a rejected account is only dismissed: no authenticator code', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct({ status: 'rejected', rejectionReason: 'No match' })] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove wallet Main wallet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this rejected wallet?' });
    expect(within(dialog).queryByLabelText('Authenticator code')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Remove wallet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, '/api/payout-accounts/bank_1/remove')[0]!.body).toEqual({});
  });

  it('cancelling changes nothing', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct()] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove wallet Main wallet' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(calls(api, '/api/payout-accounts/bank_1/remove')).toHaveLength(0);
    expect(within(p).getByText(LABEL)).toBeInTheDocument();
  });
});

describe('verification page', () => {
  it('after approval it links to Settings > Payouts and shows the review status of each wallet', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === '/api/kyc') return { body: kycState({ status: 'approved', payoutAccounts: [acct({ status: 'approved' })] }) };
      return undefined;
    });
    renderApp('/onboarding');
    expect(await screen.findByRole('link', { name: 'Manage payout wallets' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(await screen.findByText('Approved')).toBeInTheDocument();
  });
});
