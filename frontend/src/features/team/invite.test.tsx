import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, unauthorized } from '../../test/helpers';

// The page is a lazy chunk (it pulls in the phone-number library): load it once up front so the first test does not pay for it.
beforeAll(async () => {
  await import('./AcceptInvitePage');
}, 180_000);
configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());

const TOKEN = 'k'.repeat(43);
const PASSWORD = 'invitee horse battery staple 9';
const start = {
  email: 'rita@example.com',
  invitedBy: 'Ada Lovelace',
  label: 'Analyst',
  permissions: ['payments:read', 'balances:read', 'reports:read'],
  expiresAt: '2099-01-01T00:00:00.000Z',
  enrolment: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x', qr: 'data:image/png;base64,iVBORw0KGgo=' },
};

type Reply = { status?: number; body?: unknown };
function api(opts: { start?: Reply; accept?: (body: Record<string, unknown>) => Reply } = {}) {
  return mockApi((url, init) => {
    if (url === '/api/auth/session') return unauthorized;
    if (url === '/api/auth/team-invite/start') return opts.start ?? { body: start };
    if (url === '/api/auth/team-invite/accept' && init.method === 'POST')
      return opts.accept?.(JSON.parse(String(init.body))) ?? { status: 201, body: { ok: true, email: start.email } };
    return undefined;
  });
}
const gone = { status: 400, body: { error: { code: 'token_invalid', message: 'This invitation link is not valid or has expired.' } } };

async function fillDetails(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('First name'), 'Rita');
  await user.type(screen.getByLabelText('Last name'), 'Almeida');
  await user.type(screen.getByLabelText('Phone'), '+1 (415) 555-0134');
  await user.type(screen.getByLabelText('Password'), PASSWORD);
  await user.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('the invitation link', () => {
  it('reads the token from the fragment, removes it from the address bar and sends it once', async () => {
    const m = api();
    const { router } = renderApp(`/invite#token=${TOKEN}`);
    expect(await screen.findByText(/Ada Lovelace/)).toBeInTheDocument();
    expect(screen.getByText(/rita@example.com/)).toBeInTheDocument();
    expect(screen.getByText('Analyst')).toBeInTheDocument();
    expect(screen.getByText(/View payments, View balances, View reports/)).toBeInTheDocument();
    await waitFor(() => {
      expect(router.state.location.hash).toBe('');
      expect(router.state.location.search).toBe('');
      expect(router.state.location.pathname).toBe('/invite');
    });
    const starts = m.calls.filter((c) => c.url === '/api/auth/team-invite/start');
    expect(starts).toHaveLength(1);
    expect(starts[0]!.body).toEqual({ token: TOKEN });
    expect(starts[0]!.url).not.toContain(TOKEN); // never in a query string
  });

  it('does not accept the token in the query string, and a link without one says it cannot be used', async () => {
    const m = api();
    renderApp(`/invite?token=${TOKEN}`);
    expect(await screen.findByText('This invitation link cannot be used')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url === '/api/auth/team-invite/start')).toBe(false);
  });

  it.each([
    ['a token of the wrong shape', '#token=short'],
    ['no token', ''],
  ])('%s: the same plain message, and nothing is sent', async (_n, hash) => {
    const m = api();
    renderApp(`/invite${hash}`);
    expect(await screen.findByText('This invitation link cannot be used')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/login');
    expect(m.calls.some((c) => c.url === '/api/auth/team-invite/start')).toBe(false);
  });

  it('whatever the server says about a link that cannot be used, the page says the same', async () => {
    api({ start: gone });
    renderApp(`/invite#token=${TOKEN}`);
    expect(await screen.findByText('This invitation link cannot be used')).toBeInTheDocument();
    expect(screen.getByText(/expired, been replaced by a newer one, been cancelled, or already been used/)).toBeInTheDocument();
  });
});

describe('joining', () => {
  it('checks the details before the authenticator step', async () => {
    const user = userEvent.setup();
    api();
    renderApp(`/invite#token=${TOKEN}`);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(screen.getAllByText('Required').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Enter a valid phone number for the selected country')).toBeInTheDocument();
    expect(screen.getAllByText('Use at least 12 characters').length).toBeGreaterThan(0);
    expect(screen.getByText('You must accept the terms to continue')).toBeInTheDocument();
    expect(screen.queryByAltText('QR code for your authenticator app')).not.toBeInTheDocument();
  });

  it('walks details → authenticator → accepted, sends everything once, and signs nobody in', async () => {
    const user = userEvent.setup();
    let body: Record<string, unknown> = {};
    const m = api({
      accept: (b) => {
        body = b;
        return { status: 201, body: { ok: true, email: start.email } };
      },
    });
    renderApp(`/invite#token=${TOKEN}`);
    await fillDetails(user);
    expect(await screen.findByAltText('QR code for your authenticator app')).toBeInTheDocument();
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Authenticator code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Join the account' }));
    expect(await screen.findByText('You have joined the account')).toBeInTheDocument();
    expect(body).toMatchObject({
      token: TOKEN,
      firstName: 'Rita',
      lastName: 'Almeida',
      password: PASSWORD,
      code: '123456',
      acceptTerms: true,
    });
    expect(String(body.phone)).toMatch(/^\+1415555/);
    expect(m.calls.filter((c) => c.url === '/api/auth/team-invite/accept')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(document.body.textContent).not.toContain(PASSWORD); // nothing of what was typed stays on the page
    expect(document.body.textContent).not.toContain('JBSW');
  });

  it('a wrong authenticator code is shown at the field and the field is emptied', async () => {
    const user = userEvent.setup();
    api({
      accept: () => ({
        status: 400,
        body: { error: { code: 'mfa_invalid', message: 'That code is not valid. Check the app and try again.' } },
      }),
    });
    renderApp(`/invite#token=${TOKEN}`);
    await fillDetails(user);
    const code = await screen.findByLabelText('Authenticator code');
    await user.type(code, '000000');
    await user.click(screen.getByRole('button', { name: 'Join the account' }));
    expect(await screen.findByText('That code is not valid. Check the app and try again.')).toBeInTheDocument();
    expect(code).toHaveValue('');
  });

  it('a link that died meanwhile ends on the plain message', async () => {
    const user = userEvent.setup();
    api({ accept: () => gone });
    renderApp(`/invite#token=${TOKEN}`);
    await fillDetails(user);
    await user.type(await screen.findByLabelText('Authenticator code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Join the account' }));
    expect(await screen.findByText('This invitation link cannot be used')).toBeInTheDocument();
  });

  it('a password the server refuses sends the person back to the details with the reason', async () => {
    const user = userEvent.setup();
    api({
      accept: () => ({
        status: 400,
        body: {
          error: { code: 'weak_password', message: 'That password is too common.', fields: { password: 'That password is too common.' } },
        },
      }),
    });
    renderApp(`/invite#token=${TOKEN}`);
    await fillDetails(user);
    await user.type(await screen.findByLabelText('Authenticator code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Join the account' }));
    expect(await screen.findByText('That password is too common.')).toBeInTheDocument();
    expect(screen.getByLabelText('First name')).toBeInTheDocument();
  });

  it('the link to the terms and the privacy policy opens in a new tab, safely', async () => {
    api();
    renderApp(`/invite#token=${TOKEN}`);
    const terms = await screen.findByRole('link', { name: 'Terms of Service' });
    expect(terms).toHaveAttribute('target', '_blank');
    expect(terms).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});
