import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { acquirerStatus, apiError, inFuture, mockStaffApi, savedKeys, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

type Role = Parameters<typeof staffSession>[0];
const as = (role: Role) => ({ 'GET /api/admin/auth/session': { body: staffSession(role, { stepUpUntil: inFuture() }) } });

const SK = 'sk_test_A1b2C3d4E5f6G7h8I9j0K1l2';
const PK = 'pk_test_Q9w8E7r6T5y4U3i2O1p0A9s8';
const WH = 'whsec_Zx8Cv7Bn6Mq5Wd4Er3Ty2Ui1Op0';
const LSK = SK.replace('test', 'live');
const LPK = PK.replace('test', 'live');

const page = (status = acquirerStatus(), extra: Routes = {}, role: Role = 'admin') => ({
  ...as(role),
  'GET /api/admin/acquirer': { body: status },
  ...extra,
});
const saved = (mode: 'test' | 'live') => ({
  status: acquirerStatus()
    .providers[0]!.modes.map((m) => (m.mode === mode ? { ...m, ...savedKeys(mode) } : m))
    .find((m) => m.mode === mode),
  verification: { mode, providerAccount: 'acct_1AbCdEf', livemode: mode === 'live' },
  saved: true,
});
const type = (el: HTMLElement, v: string) => userEvent.type(el, v, { delay: null });
const field = (name: RegExp | string) => screen.getByLabelText(name);
const dialog = () => screen.getByRole('dialog');

describe('the Acquirer page', () => {
  it('is for administrators: in the navigation, with Stripe test and live, the state of each and the webhook address to register', async () => {
    mockStaffApi(page());
    renderApp('/admin/acquirer');
    expect(await screen.findByRole('heading', { name: 'Acquirer' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Acquirer' })).toBeInTheDocument();
    const test = await screen.findByRole('region', { name: /Stripe Test keys/ });
    expect(within(test).getByText('Not configured')).toBeInTheDocument();
    expect(within(test).getByText(/built-in sandbox/)).toBeInTheDocument();
    expect(within(test).getByText('https://pay.example.test/webhooks/stripe/test')).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Copy the test webhook address' })).toBeInTheDocument();
    const live = screen.getByRole('region', { name: /Stripe Live keys/ });
    expect(within(live).getByText('Live payments are off')).toBeInTheDocument();
    expect(within(live).getByRole('button', { name: 'Configure keys' })).toBeInTheDocument();
    expect(within(live).queryByRole('button', { name: 'Remove keys' })).not.toBeInTheDocument();
  });

  it('shows what is saved only as hints: the last characters, the public key, the account and who changed it', async () => {
    mockStaffApi(page(acquirerStatus(savedKeys('test'), {})));
    renderApp('/admin/acquirer');
    const test = await screen.findByRole('region', { name: /Stripe Test keys/ });
    expect(within(test).getByText('Configured')).toBeInTheDocument();
    expect(within(test).getByText('sk_test_…a1b2')).toBeInTheDocument();
    expect(within(test).getByText('whsec_…c3d4')).toBeInTheDocument();
    expect(within(test).getByText('pk_test_publishableBODY1234')).toBeInTheDocument();
    expect(within(test).getByText('acct_1AbCdEf')).toBeInTheDocument();
    expect(within(test).getByText(/by Sam Admin/)).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Replace keys' })).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Remove keys' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/sk_test_[A-Za-z0-9]{10}/);
  });

  it('marks keys that come from the server environment as legacy, and unreadable ones as a problem', async () => {
    mockStaffApi(
      page(
        acquirerStatus(
          { source: 'environment', configured: true, secretKeyHint: 'sk_test_…9z9z' },
          savedKeys('live', { state: 'unreadable', configured: false }),
        ),
      ),
    );
    renderApp('/admin/acquirer');
    const test = await screen.findByRole('region', { name: /Stripe Test keys/ });
    expect(within(test).getByText('Environment (legacy)')).toBeInTheDocument();
    expect(within(test).getByText(/STRIPE_\* settings of the server/)).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Configure keys' })).toBeInTheDocument();
    const live = screen.getByRole('region', { name: /Stripe Live keys/ });
    expect(within(live).getByText('Cannot be read')).toBeInTheDocument();
    expect(within(live).getByText(/another encryption key/)).toBeInTheDocument();
  });

  it('is not offered to reviewers or support: not in the navigation, and the page says there is no access (nothing is requested)', async () => {
    for (const role of ['reviewer', 'support'] as const) {
      const m = mockStaffApi(page(acquirerStatus(), {}, role));
      const { unmount } = renderApp('/admin/acquirer');
      expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Acquirer' })).not.toBeInTheDocument();
      expect(m.calls.some((c) => c.url.startsWith('/api/admin/acquirer'))).toBe(false);
      unmount();
    }
  });

  it('shows a retryable error when the status cannot be loaded', async () => {
    mockStaffApi({ ...as('admin'), 'GET /api/admin/acquirer': apiError(500, 'internal_error', 'Something went wrong') });
    renderApp('/admin/acquirer');
    expect(await screen.findByText('We could not load the acquirer settings')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe('Configure keys', () => {
  async function open(name: RegExp, status = acquirerStatus(), extra: Routes = {}) {
    const m = mockStaffApi(page(status, extra));
    renderApp('/admin/acquirer');
    const s = await screen.findByRole('region', { name });
    await userEvent.click(within(s).getByRole('button', { name: /Configure keys|Replace keys/ }));
    await screen.findByRole('dialog');
    return m;
  }

  it('opens EMPTY, hides the secrets, and keeps password managers away from them', async () => {
    await open(/Stripe Test keys/);
    expect(dialog()).toHaveAccessibleName('Configure Stripe test keys');
    for (const l of [/Secret key/, /Webhook signing secret/]) {
      const f = field(l) as HTMLInputElement;
      expect(f.type).toBe('password');
      expect(f.value).toBe('');
      expect(f).toHaveAttribute('autocomplete', 'new-password');
    }
    expect((field(/Publishable key/) as HTMLInputElement).value).toBe('');
    expect(within(dialog()).queryByLabelText(/Type LIVE/)).not.toBeInTheDocument();
  });

  it('checks the keys before anything is sent: empty fields, a live key in test mode, a short code', async () => {
    const m = await open(/Stripe Test keys/);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
    expect(await within(dialog()).findByText('Enter the secret key')).toBeInTheDocument();
    expect(within(dialog()).getByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    await type(field(/Secret key/), LSK);
    await type(field(/Publishable key/), PK);
    await type(field(/Webhook signing secret/), WH);
    await type(field(/Authenticator code/), '123456');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
    expect(await within(dialog()).findByText(/This is a live key/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('sends the keys and the code once, shows what the provider confirmed, and forgets the keys', async () => {
    const m = await open(/Stripe Test keys/, acquirerStatus(), { 'PUT /api/admin/acquirer/stripe/test': { body: saved('test') } });
    await type(field(/Secret key/), SK);
    await type(field(/Publishable key/), PK);
    await type(field(/Webhook signing secret/), WH);
    await type(field(/Authenticator code/), '123456');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
    expect(await within(dialog()).findByText('Keys saved')).toBeInTheDocument();
    expect(within(dialog()).getByText('acct_1AbCdEf')).toBeInTheDocument();
    expect(within(dialog()).getByText('https://pay.example.test/webhooks/stripe/test')).toBeInTheDocument();
    const puts = m.calls.filter((c) => c.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]!.body).toEqual({ secretKey: SK, publishableKey: PK, webhookSecret: WH, totpCode: '123456' });
    expect(puts[0]!.url).not.toMatch(/sk_|whsec_/); // never in an address
    // the keys are gone from the page, the storage and the form
    expect(document.body.textContent).not.toContain(SK);
    expect(document.body.textContent).not.toContain(WH);
    expect(within(dialog()).queryByLabelText(/Secret key/)).not.toBeInTheDocument();
    expect(JSON.stringify({ ...localStorage })).not.toContain('sk_');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('sk_');
    await waitFor(() => expect(m.calls.filter((c) => c.url === '/api/admin/acquirer' && c.method === 'GET').length).toBeGreaterThan(1)); // the list is refreshed
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closing the dialog empties every field: the next opening starts from nothing', async () => {
    await open(/Stripe Test keys/);
    await type(field(/Secret key/), SK);
    await type(field(/Authenticator code/), '123456');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(within(screen.getByRole('region', { name: /Stripe Test keys/ })).getByRole('button', { name: 'Configure keys' }));
    await screen.findByRole('dialog');
    expect((field(/Secret key/) as HTMLInputElement).value).toBe('');
    expect((field(/Authenticator code/) as HTMLInputElement).value).toBe('');
  });

  it('live: a warning, the typed word LIVE, and the word travels with the request', async () => {
    const m = await open(/Stripe Live keys/, acquirerStatus(), { 'PUT /api/admin/acquirer/stripe/live': { body: saved('live') } });
    expect(dialog()).toHaveAccessibleName('Configure Stripe live keys');
    expect(within(dialog()).getByText('Live keys move real money')).toBeInTheDocument();
    await type(field(/Secret key/), LSK);
    await type(field(/Publishable key/), LPK);
    await type(field(/Webhook signing secret/), WH);
    await type(field(/Authenticator code/), '123456');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
    expect(await within(dialog()).findByText('Type LIVE to confirm', { selector: 'p, span, div' })).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
    await type(field(/Type LIVE to confirm/), 'LIVE');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
    await within(dialog()).findByText('Keys saved');
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ confirm: 'LIVE', totpCode: '123456' });
  });

  it('replacing: the webhook secret may be left empty (and is then not sent)', async () => {
    const m = await open(/Stripe Test keys/, acquirerStatus(savedKeys('test')), {
      'PUT /api/admin/acquirer/stripe/test': { body: saved('test') },
    });
    expect(dialog()).toHaveAccessibleName('Replace Stripe test keys');
    await type(field(/Secret key/), SK);
    await type(field(/Publishable key/), PK);
    await type(field(/Authenticator code/), '123456');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Replace keys' }));
    await within(dialog()).findByText('Keys saved');
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toEqual({ secretKey: SK, publishableKey: PK, totpCode: '123456' });
  });

  it('a wrong authenticator code is shown on the code field, the code is cleared, the keys are kept to try again', async () => {
    await open(/Stripe Test keys/, acquirerStatus(), {
      'PUT /api/admin/acquirer/stripe/test': apiError(401, 'mfa_invalid', 'That code is not valid. Try again.'),
    });
    await type(field(/Secret key/), SK);
    await type(field(/Publishable key/), PK);
    await type(field(/Webhook signing secret/), WH);
    await type(field(/Authenticator code/), '123456');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
    expect(await within(dialog()).findByText(/That code is not valid/)).toBeInTheDocument();
    expect((field(/Authenticator code/) as HTMLInputElement).value).toBe('');
    expect((field(/Secret key/) as HTMLInputElement).value).toBe(SK);
  });

  it('the provider refusing a key lands on that field; an unreachable provider, a lockout and a rate limit are explained', async () => {
    const cases: Array<[ReturnType<typeof apiError>, RegExp]> = [
      [
        apiError(400, 'validation_error', 'Please check the highlighted fields.', {
          fields: { secretKey: 'Stripe did not accept this key' },
        }),
        /Stripe did not accept this key/,
      ],
      [
        apiError(503, 'processor_unavailable', 'Stripe could not be reached to verify the keys. Nothing was saved. Try again.'),
        /Nothing was saved/,
      ],
      [apiError(429, 'account_locked', 'Too many failed attempts. Try again in 15 minutes.'), /Too many failed attempts/],
      [apiError(429, 'rate_limited', 'Too many requests. Please wait a moment and try again.'), /Too many requests/],
    ];
    for (const [reply, expected] of cases) {
      mockStaffApi(page(acquirerStatus(), { 'PUT /api/admin/acquirer/stripe/test': reply }));
      const { unmount } = renderApp('/admin/acquirer');
      await userEvent.click(
        within(await screen.findByRole('region', { name: /Stripe Test keys/ })).getByRole('button', { name: 'Configure keys' }),
      );
      await screen.findByRole('dialog');
      await type(field(/Secret key/), SK);
      await type(field(/Publishable key/), PK);
      await type(field(/Webhook signing secret/), WH);
      await type(field(/Authenticator code/), '123456');
      await userEvent.click(within(dialog()).getByRole('button', { name: 'Save keys' }));
      expect(await within(dialog()).findByText(expected)).toBeInTheDocument();
      expect(within(dialog()).queryByText('Keys saved')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('does not send twice when the button is clicked twice', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const m = mockStaffApi(
      page(acquirerStatus(), {
        'PUT /api/admin/acquirer/stripe/test': () => {
          void gate;
          return { body: saved('test') };
        },
      }),
    );
    renderApp('/admin/acquirer');
    await userEvent.click(
      within(await screen.findByRole('region', { name: /Stripe Test keys/ })).getByRole('button', { name: 'Configure keys' }),
    );
    await screen.findByRole('dialog');
    await type(field(/Secret key/), SK);
    await type(field(/Publishable key/), PK);
    await type(field(/Webhook signing secret/), WH);
    await type(field(/Authenticator code/), '123456');
    const save = within(dialog()).getByRole('button', { name: 'Save keys' });
    await userEvent.dblClick(save);
    release();
    await within(dialog()).findByText('Keys saved');
    expect(m.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });
});

describe('Remove keys', () => {
  async function open(name: RegExp, status: ReturnType<typeof acquirerStatus>, extra: Routes = {}) {
    const m = mockStaffApi(page(status, extra));
    renderApp('/admin/acquirer');
    await userEvent.click(within(await screen.findByRole('region', { name })).getByRole('button', { name: 'Remove keys' }));
    await screen.findByRole('dialog');
    return m;
  }
  it('needs a fresh code, sends it, and refreshes the page', async () => {
    const m = await open(/Stripe Test keys/, acquirerStatus(savedKeys('test')), {
      'DELETE /api/admin/acquirer/stripe/test': { body: acquirerStatus().providers[0]!.modes[0] },
    });
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove keys' }));
    expect(await within(dialog()).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await type(field(/Authenticator code/), '654321');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove keys' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(m.calls.find((c) => c.method === 'DELETE')!.body).toEqual({ totpCode: '654321' });
    expect(await screen.findByText('Stripe test keys removed')).toBeInTheDocument();
  });
  it('live also needs the word LIVE', async () => {
    const m = await open(/Stripe Live keys/, acquirerStatus({}, savedKeys('live')), {
      'DELETE /api/admin/acquirer/stripe/live': { body: acquirerStatus().providers[0]!.modes[1] },
    });
    await type(field(/Authenticator code/), '654321');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove keys' }));
    expect(await within(dialog()).findByText('Type LIVE to confirm', { selector: 'p, span, div' })).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await type(field(/Type LIVE to confirm/), 'LIVE');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove keys' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'DELETE')).toBe(true));
    expect(m.calls.find((c) => c.method === 'DELETE')!.body).toEqual({ totpCode: '654321', confirm: 'LIVE' });
  });
  it('a wrong code is shown on the field and nothing is removed', async () => {
    await open(/Stripe Test keys/, acquirerStatus(savedKeys('test')), {
      'DELETE /api/admin/acquirer/stripe/test': apiError(401, 'mfa_invalid', 'That code is not valid. Try again.'),
    });
    await type(field(/Authenticator code/), '654321');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove keys' }));
    expect(await within(dialog()).findByText(/That code is not valid/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
