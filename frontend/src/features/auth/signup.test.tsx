import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session, unauthorized } from '../../test/helpers';

// The page is a lazy chunk (it pulls in the phone-number library): load it once up front so the first test does not pay for it.
beforeAll(async () => {
  await import('./SignupPage');
}, 120000);

configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const REG_ID = 'reg_' + 'a'.repeat(40);
const start = (over: Partial<{ resendAvailableAt: string; expiresAt: string; registrationId: string }> = {}) => ({
  registrationId: REG_ID,
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  resendAvailableAt: new Date(Date.now() + 60_000).toISOString(),
  codeLength: 6,
  emailMasked: 'a***@example.com',
  ...over,
});
const err = (status: number, code: string, message: string, headers?: Record<string, string>) => ({
  status,
  ...(headers ? { headers } : {}),
  body: { error: { code, message } },
});

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('First name'), 'Ada');
  await user.type(screen.getByLabelText('Last name'), 'Lovelace');
  await user.type(screen.getByLabelText('Work email'), 'ada@example.com');
  await user.type(screen.getByLabelText('Phone'), '+1 (415) 555-0134');
  await user.type(screen.getByLabelText('Password'), 'a long passphrase here');
  await user.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
  await user.click(screen.getByRole('button', { name: 'Create account' }));
}

type Route = Parameters<typeof mockApi>[0];
const api = (extra: Route) => mockApi((url, init) => (url === '/api/auth/session' ? unauthorized : extra(url, init)));
const dialog = () => screen.findByRole('dialog', { name: 'Verify your email' });

describe('signup form', () => {
  it('validates fields before calling the API', async () => {
    const user = userEvent.setup();
    const m = api(() => undefined);
    renderApp('/signup');
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    expect(screen.getAllByText('Required').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid phone number for the selected country')).toBeInTheDocument();
    expect(screen.getAllByText('Use at least 12 characters').length).toBeGreaterThan(0);
    expect(screen.getByText('You must accept the terms to continue')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.startsWith('/api/auth/signup'))).toBe(false);
  });

  it('links the terms and privacy checkbox to the in-app pages, in a new tab, safely', async () => {
    api(() => undefined);
    renderApp('/signup');
    for (const [name, href] of [
      ['Terms of Service', '/terms'],
      ['Privacy Policy', '/privacy'],
    ] as const) {
      const a = (await screen.findAllByRole('link', { name })).find((l) => l.getAttribute('target') === '_blank')!;
      expect(a).toHaveAttribute('href', href);
      expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('maps server field errors from /start and shows a retry hint on 429', async () => {
    const user = userEvent.setup();
    let n = 0;
    api((url) => {
      if (url !== '/api/auth/signup/start') return undefined;
      n++;
      return n === 1
        ? {
            status: 422,
            body: { error: { code: 'validation_error', message: 'Check the form', fields: { email: 'Enter a valid email address' } } },
          }
        : err(429, 'rate_limited', 'Too many requests.', { 'retry-after': '120' });
    });
    renderApp('/signup');
    await fillAndSubmit(user);
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/Too many attempts\. Try again in 2 minutes\./)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('e-mail verification dialog', () => {
  it('start → dialog → code (auto-submit) → verify → /home, keeping the id out of storage', async () => {
    const user = userEvent.setup();
    const m = api((url) => {
      if (url === '/api/auth/signup/start') return { body: start() };
      if (url === '/api/auth/signup/verify') return { body: { status: 'ok', session: session() } };
      return undefined;
    });
    const { router } = renderApp('/signup');
    await fillAndSubmit(user);
    const d = within(await dialog());
    expect(m.calls.find((c) => c.url === '/api/auth/signup/start')!.body).toMatchObject({
      email: 'ada@example.com',
      phone: '+14155550134',
      acceptTerms: true,
    });
    expect(d.getByText('We sent a 6-digit code to a***@example.com.')).toBeInTheDocument();
    expect(d.getByText(/expires in 10 minutes/)).toBeInTheDocument();
    const field = d.getByLabelText('Verification code');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('maxlength', '7');
    expect(field).toHaveFocus();
    expect(d.getByRole('button', { name: /Resend code in/ })).toBeDisabled();

    await user.type(field, '12345a6'); // letters are dropped; the 6th digit triggers the submit
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(m.calls.filter((c) => c.url === '/api/auth/signup/verify')).toHaveLength(1);
    expect(m.calls.find((c) => c.url === '/api/auth/signup/verify')!.body).toEqual({ registrationId: REG_ID, code: '123456' });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(REG_ID);
    expect(router.state.location.search + router.state.location.pathname).not.toContain(REG_ID);
  });

  it('accepts a pasted "123 456"', async () => {
    const user = userEvent.setup();
    const m = api((url) => {
      if (url === '/api/auth/signup/start') return { body: start() };
      if (url === '/api/auth/signup/verify') return { body: { status: 'ok', session: session() } };
      return undefined;
    });
    renderApp('/signup');
    await fillAndSubmit(user);
    await user.click(within(await dialog()).getByLabelText('Verification code'));
    await user.paste('123 456');
    await waitFor(() =>
      expect(m.calls.find((c) => c.url === '/api/auth/signup/verify')?.body).toEqual({ registrationId: REG_ID, code: '123456' }),
    );
  });

  it('shows an inline error for a wrong code, clears the field and keeps the dialog open', async () => {
    const user = userEvent.setup();
    api((url) => {
      if (url === '/api/auth/signup/start') return { body: start() };
      if (url === '/api/auth/signup/verify') return err(400, 'code_invalid', 'Invalid code');
      return undefined;
    });
    renderApp('/signup');
    await fillAndSubmit(user);
    const d = within(await dialog());
    await user.type(d.getByLabelText('Verification code'), '000000');
    expect(await d.findByText("That code isn't right. Check the email and try again.")).toBeInTheDocument();
    expect(d.getByLabelText('Verification code')).toHaveValue('');
    expect(d.getByLabelText('Verification code')).toHaveFocus();
  });

  it('closes the dialog and shows a banner when the registration expired', async () => {
    const user = userEvent.setup();
    api((url) => {
      if (url === '/api/auth/signup/start') return { body: start() };
      if (url === '/api/auth/signup/verify') return err(410, 'registration_expired', 'Expired');
      return undefined;
    });
    renderApp('/signup');
    await fillAndSubmit(user);
    await user.type(within(await dialog()).getByLabelText('Verification code'), '123456');
    expect(await screen.findByText('Your verification expired. Please submit the form again.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('First name')).toHaveValue('Ada'); // the form is kept
  });

  it('resend unlocks after the countdown and requests a fresh code', async () => {
    const user = userEvent.setup();
    const m = api((url) => {
      if (url === '/api/auth/signup/start') return { body: start({ resendAvailableAt: new Date(Date.now() + 2000).toISOString() }) };
      if (url === '/api/auth/signup/resend') return { body: start({ registrationId: 'reg_' + 'b'.repeat(40) }) };
      return undefined;
    });
    renderApp('/signup');
    await fillAndSubmit(user);
    const d = within(await dialog());
    expect(d.getByRole('button', { name: /Resend code in 0:0[12]/ })).toBeDisabled();
    const resend = await d.findByRole('button', { name: 'Resend code' });
    expect(resend).toBeEnabled();
    await user.click(resend);
    expect(await d.findByText(/We sent a new code/)).toBeInTheDocument();
    expect(m.calls.find((c) => c.url === '/api/auth/signup/resend')!.body).toEqual({ registrationId: REG_ID });
    expect(d.getByRole('button', { name: /Resend code in/ })).toBeDisabled(); // locked again
  });

  it('"Use a different email" closes the dialog and focuses the email field; Cancel closes too', async () => {
    const user = userEvent.setup();
    api((url) => (url === '/api/auth/signup/start' ? { body: start() } : undefined));
    renderApp('/signup');
    await fillAndSubmit(user);
    await user.click(within(await dialog()).getByRole('button', { name: 'Use a different email' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText('Work email')).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows a retry hint when verifying is rate limited, and is not closed by a backdrop click', async () => {
    const user = userEvent.setup();
    api((url) => {
      if (url === '/api/auth/signup/start') return { body: start() };
      if (url === '/api/auth/signup/verify') return err(429, 'rate_limited', 'Slow down', { 'retry-after': '30' });
      return undefined;
    });
    renderApp('/signup');
    await fillAndSubmit(user);
    const d = within(await dialog());
    await user.type(d.getByLabelText('Verification code'), '123456');
    expect(await d.findByText(/Too many attempts\. Try again in 30 seconds\./)).toBeInTheDocument();
    const overlay = document.querySelector('.overlay')!;
    await user.pointer({ keys: '[MouseLeft]', target: overlay });
    expect(screen.getByRole('dialog', { name: 'Verify your email' })).toBeInTheDocument();
  });
});

describe('signup form: product updates', () => {
  it('offers the e-mail opt-in unticked (consent must be an action) and does not require it', async () => {
    api(() => undefined);
    renderApp('/signup');
    const box = await screen.findByRole('checkbox', { name: 'Send me product updates and offers (optional)' });
    expect(box).not.toBeChecked();
    expect(box).not.toBeRequired();
  });

  it.each([[false], [true]])('sends marketingOptIn %s (ticked = true, left alone = false)', async (tick) => {
    const user = userEvent.setup();
    const m = api((url) => (url === '/api/auth/signup/start' ? { body: start() } : undefined));
    renderApp('/signup');
    await user.type(await screen.findByLabelText('First name'), 'Ada');
    await user.type(screen.getByLabelText('Last name'), 'Lovelace');
    await user.type(screen.getByLabelText('Work email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Phone'), '+1 (415) 555-0134');
    await user.type(screen.getByLabelText('Password'), 'a long passphrase here');
    await user.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
    if (tick) await user.click(screen.getByRole('checkbox', { name: 'Send me product updates and offers (optional)' }));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await dialog();
    expect(m.calls.find((c) => c.url === '/api/auth/signup/start')!.body).toMatchObject({ marketingOptIn: tick });
  });
});
