import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BankAccountDto, PayoutAccountRequestResponse } from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, session } from '../../test/helpers';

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

const acct = (over: Partial<BankAccountDto> = {}): BankAccountDto => ({
  id: 'bank_1',
  currency: 'USD',
  accountHolder: 'Ada Lovelace',
  label: 'Account •••• 6789',
  status: 'in_review',
  rejectionReason: null,
  createdAt: '2026-01-02T12:00:00.000Z',
  ...over,
});
const reqResponse = (currency: 'USD' | 'EUR' = 'USD', resendInSeconds = 0): PayoutAccountRequestResponse => ({
  requestId: REQUEST_ID,
  currency,
  label: currency === 'USD' ? 'Account •••• 6789' : 'IBAN •••• 3000',
  emailMasked: 'a***@example.com',
  codeLength: 6,
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  resendAvailableAt: new Date(Date.now() + resendInSeconds * 1000).toISOString(),
});
const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });

interface Opts {
  accounts?: BankAccountDto[];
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
  let lastRequestCurrency: 'USD' | 'EUR' = 'USD';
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
      const b = JSON.parse(String(init.body)) as { currency: 'USD' | 'EUR' };
      lastRequestCurrency = b.currency;
      return { status: 201, body: reqResponse(b.currency, o.resendInSeconds ?? 30) };
    }
    if (url === `/api/payout-accounts/requests/${REQUEST_ID}/confirm`) {
      if (o.confirmError) return o.confirmError;
      const b = JSON.parse(String(init.body)) as { emailCode: string; totpCode: string };
      if (b.emailCode !== EMAIL_CODE || b.totpCode !== TOTP_CODE)
        return err(400, 'code_invalid', 'One of the codes is not correct. Check both and try again.');
      const created = acct({
        id: 'bank_new',
        currency: lastRequestCurrency,
        label: lastRequestCurrency === 'USD' ? 'Account •••• 6789' : 'IBAN •••• 3000',
        createdAt: '2026-02-03T12:00:00.000Z',
      });
      accounts = [...accounts, created];
      return { body: { ok: true, accountId: created.id, currency: created.currency, label: created.label } };
    }
    if (url === `/api/payout-accounts/requests/${REQUEST_ID}/resend`) return { body: reqResponse(lastRequestCurrency, 30) };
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
const slot = (p: HTMLElement, currency: string) => within(p).getByRole('listitem', { name: `${currency} payout account` });

async function fillBank(dialog: HTMLElement, user: ReturnType<typeof userEvent.setup>) {
  await user.type(within(dialog).getByLabelText('Routing number'), '021000021');
  await user.type(within(dialog).getByLabelText('Account number'), '000123456789');
}
async function openAdd(user: ReturnType<typeof userEvent.setup>, currency = 'USD') {
  const p = await panel();
  await user.click(await within(p).findByRole('button', { name: `Add ${currency} payout account` }));
  return screen.findByRole('dialog', { name: `Add ${currency} payout account` });
}
async function toConfirmStep(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await openAdd(user);
  await fillBank(dialog, user);
  await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
  return screen.findByRole('dialog', { name: 'Confirm your USD payout account' });
}

describe('Settings > Payouts: the slots', () => {
  it('is a tab, selected by ?tab=payouts, with one slot per currency and a clear empty state', async () => {
    fake();
    renderApp('/settings?tab=payouts');
    expect(await screen.findByRole('tab', { name: 'Payouts', selected: true })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Profile', 'Security', 'Payouts', 'Activity']);
    const p = await panel();
    await within(p).findByRole('list', { name: 'Payout accounts' });
    for (const c of ['USD', 'EUR']) {
      expect(within(slot(p, c)).getByText(`No ${c} payout account yet.`)).toBeInTheDocument();
      expect(within(slot(p, c)).getByRole('button', { name: `Add ${c} payout account` })).toBeEnabled();
    }
  });

  it('without two-factor authentication the add buttons are disabled and a card sends the user to turn it on first', async () => {
    const user = userEvent.setup();
    fake({ mfa: false });
    const { router } = renderApp('/settings?tab=payouts');
    const p = await panel();
    const link = await within(p).findByRole('link', { name: 'Turn on two-step verification' });
    await within(p).findByRole('list', { name: 'Payout accounts' });
    expect(link).toHaveAttribute('href', '/settings?tab=security');
    expect(within(p).getByText('Turn on two-step verification first')).toBeInTheDocument();
    const add = within(slot(p, 'USD')).getByRole('button', { name: 'Add USD payout account' });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription('Turn on two-step verification first.');
    await user.click(add);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(link);
    expect(router.state.location.search).toBe('?tab=security');
  });

  it('before identity approval accounts are added during verification, not here', async () => {
    fake({ kyc: 'in_progress', accounts: [acct()] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    expect(await within(p).findByRole('link', { name: 'Continue verification' })).toHaveAttribute('href', '/onboarding');
    expect(within(p).queryByRole('button', { name: /Add .* payout account|Remove/ })).not.toBeInTheDocument();
    expect(within(p).getByText('Account •••• 6789')).toBeInTheDocument();
  });

  it('shows status badges, the rejection reason, and allows only one active account per currency', async () => {
    fake({
      accounts: [
        acct({ id: 'bank_a', status: 'approved' }),
        acct({
          id: 'bank_b',
          currency: 'EUR',
          label: 'IBAN •••• 3000',
          status: 'rejected',
          rejectionReason: 'The holder name does not match the business',
        }),
      ],
    });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await within(p).findByRole('list', { name: 'Payout accounts' });
    const usd = slot(p, 'USD');
    expect(within(usd).getByText('Approved')).toBeInTheDocument();
    expect(within(usd).queryByRole('button', { name: /Add USD/ })).not.toBeInTheDocument(); // one per currency
    expect(within(usd).getByText(/One payout account per currency/)).toBeInTheDocument();
    const eur = slot(p, 'EUR');
    expect(within(eur).getByText('Rejected')).toBeInTheDocument();
    expect(within(eur).getByText('Not approved: The holder name does not match the business')).toBeInTheDocument();
    expect(within(eur).getByRole('button', { name: 'Add EUR payout account' })).toBeEnabled(); // a rejected one does not block a new one
  });

  it('an account in review says so', async () => {
    fake({ accounts: [acct()] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    const usd = await within(p).findByRole('listitem', { name: 'USD payout account' });
    expect(within(usd).getByText('In review')).toBeInTheDocument();
    expect(within(usd).getByText(/Waiting for review/)).toBeInTheDocument();
  });

  it('shows a retry when the accounts cannot be loaded', async () => {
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
    expect(await within(p).findByText('We couldn’t load your payout accounts', undefined, { timeout: 8000 })).toBeInTheDocument();
    fail = false;
    await user.click(within(p).getByRole('button', { name: 'Try again' }));
    expect(await within(p).findByText('Account •••• 6789')).toBeInTheDocument();
  });
});

describe('adding a payout account: bank details, then two codes, then review', () => {
  it('walks the three steps and ends with the account in review', async () => {
    const user = userEvent.setup();
    const api = fake();
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);

    // step 1: the same validated form, currency fixed, holder suggested from verification
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Account holder name')).toHaveValue('Ada Lovelace');
    await user.type(within(dialog).getByLabelText('Routing number'), '123456789');
    await user.type(within(dialog).getByLabelText('Account number'), '000123456789');
    expect(await within(dialog).findByText(/routing number is not valid/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(calls(api, '/api/payout-accounts/requests')).toHaveLength(0); // client-side checksum first
    await user.clear(within(dialog).getByLabelText('Routing number'));
    await user.type(within(dialog).getByLabelText('Routing number'), '021000021');
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(calls(api, '/api/payout-accounts/requests')[0]!.body).toEqual({
      currency: 'USD',
      accountHolder: 'Ada Lovelace',
      routingNumber: '021000021',
      accountNumber: '000123456789',
    });

    // step 2: both codes
    const confirm = await screen.findByRole('dialog', { name: 'Confirm your USD payout account' });
    expect(within(confirm).getByText('a***@example.com')).toBeInTheDocument();
    expect(within(confirm).getByText('Account •••• 6789')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('000123456789'); // the number is gone from the page once the request is stored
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
    const usd = await within(p).findByRole('listitem', { name: 'USD payout account' });
    expect(await within(usd).findByText('In review')).toBeInTheDocument();
    expect(within(usd).queryByRole('button', { name: /Add USD/ })).not.toBeInTheDocument(); // the slot is taken
    expect(within(slot(p, 'EUR')).getByRole('button', { name: 'Add EUR payout account' })).toBeEnabled();

    // nothing sensitive lingers in the browser
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/000123456789|req_|123456|654321/);
    expect(window.location.href).not.toMatch(/req_|123456|000123456789/);
  });

  it('a EUR account takes an IBAN (compact in the request)', async () => {
    const user = userEvent.setup();
    const api = fake();
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user, 'EUR');
    await user.type(within(dialog).getByLabelText('IBAN'), 'de89370400440532013000');
    expect(within(dialog).getByLabelText('IBAN')).toHaveValue('DE89 3704 0044 0532 0130 00');
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await screen.findByRole('dialog', { name: 'Confirm your EUR payout account' });
    expect(calls(api, '/api/payout-accounts/requests')[0]!.body).toEqual({
      currency: 'EUR',
      accountHolder: 'Ada Lovelace',
      iban: 'DE89370400440532013000',
    });
  });

  it('asks for the password inside the same dialog when a recent confirmation is needed, keeps what was typed, then retries', async () => {
    const user = userEvent.setup();
    const api = fake({ needReauth: true });
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await fillBank(dialog, user);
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
    await screen.findByRole('dialog', { name: 'Confirm your USD payout account' });
    const sent = calls(api, '/api/payout-accounts/requests');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toEqual(sent[0]!.body); // exactly what was typed
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('correct-horse');
  });

  it('cancelling the password step goes back to the form with the numbers still there', async () => {
    const user = userEvent.setup();
    fake({ needReauth: true });
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await fillBank(dialog, user);
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await within(dialog).findByLabelText('Password');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByLabelText('Account number')).toHaveValue('000123456789');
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
    const back = await screen.findByRole('dialog', { name: 'Add USD payout account' });
    expect(within(back).getByText('Too many incorrect codes. Please start again.')).toBeInTheDocument();
    expect(within(back).getByLabelText('Account number')).toHaveValue(''); // the numbers were cleared when the request was stored
  });

  it('a conflict from the server (one account per currency) is shown on the form', async () => {
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({ mfaEnabled: true }, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === '/api/kyc') return { body: kycState({ status: 'approved', country: 'US' }) };
      if (url === '/api/payout-accounts' && (init.method ?? 'GET') === 'GET') return { body: { data: [] } };
      if (url === '/api/payout-accounts/requests')
        return err(409, 'payout_account_exists', 'You already have a USD payout account (in review). Remove it first to add another.');
      return undefined;
    });
    renderApp('/settings?tab=payouts');
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Account holder name'), 'Ada Lovelace');
    await fillBank(dialog, user);
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText(/already have a USD payout account/)).toBeInTheDocument();
  });
});

describe('removing a payout account', () => {
  it('needs an authenticator code for an approved or in-review account', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct({ status: 'approved' })] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove account Account •••• 6789' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this payout account?' });
    expect(within(dialog).getByText(/Payouts already requested are not affected/)).toBeInTheDocument();
    const code = within(dialog).getByLabelText('Authenticator code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    await user.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(calls(api, '/api/payout-accounts/bank_1/remove')).toHaveLength(0);
    await user.type(code, '000000');
    await user.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    expect(await within(dialog).findByText(/That code is not correct/)).toBeInTheDocument();
    expect(code).toHaveValue('');
    await user.type(code, TOTP_CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, '/api/payout-accounts/bank_1/remove').at(-1)!.body).toEqual({ totpCode: TOTP_CODE });
    expect(await within(p).findByText('No USD payout account yet.')).toBeInTheDocument();
    expect(await screen.findByText('Payout account removed')).toBeInTheDocument();
  });

  it('asks for the password in the same dialog when needed, then repeats the removal with the same code', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct()], needReauth: true });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove account Account •••• 6789' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this payout account?' });
    await user.type(within(dialog).getByLabelText('Authenticator code'), TOTP_CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    await user.type(await within(dialog).findByLabelText('Password'), 'correct-horse-battery');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm password' }));
    expect(await within(p).findByText('No USD payout account yet.')).toBeInTheDocument();
    const removes = calls(api, '/api/payout-accounts/bank_1/remove');
    expect(removes).toHaveLength(2);
    expect(removes[1]!.body).toEqual({ totpCode: TOTP_CODE });
  });

  it('a rejected account is only dismissed: no authenticator code', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct({ status: 'rejected', rejectionReason: 'No match' })] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove account Account •••• 6789' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this rejected account?' });
    expect(within(dialog).queryByLabelText('Authenticator code')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, '/api/payout-accounts/bank_1/remove')[0]!.body).toEqual({});
  });

  it('cancelling changes nothing', async () => {
    const user = userEvent.setup();
    const api = fake({ accounts: [acct()] });
    renderApp('/settings?tab=payouts');
    const p = await panel();
    await user.click(await within(p).findByRole('button', { name: 'Remove account Account •••• 6789' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(calls(api, '/api/payout-accounts/bank_1/remove')).toHaveLength(0);
    expect(within(p).getByText('Account •••• 6789')).toBeInTheDocument();
  });
});

describe('verification page', () => {
  it('after approval it links to Settings > Payouts and shows the review status of each account', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === '/api/kyc') return { body: kycState({ status: 'approved', bankAccounts: [acct({ status: 'approved' })] }) };
      return undefined;
    });
    renderApp('/onboarding');
    expect(await screen.findByRole('link', { name: 'Manage payout accounts' })).toHaveAttribute('href', '/settings?tab=payouts');
    expect(await screen.findByText('Approved')).toBeInTheDocument();
  });
});
