import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../test/helpers';
import { describeEvent, describeUserAgent } from './describe';
import { groupSecret } from './EnableMfaDialog';

// The page is a lazy chunk with many modules (it pulls in the phone-number library): load it once up front so no test pays for it on a busy machine.
beforeAll(async () => {
  await import('./SettingsPage');
}, 180_000);

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 6000 });
afterEach(() => {
  vi.unstubAllGlobals();
});

const CODES = [
  'aaaaa-11111',
  'bbbbb-22222',
  'ccccc-33333',
  'ddddd-44444',
  'eeeee-55555',
  'fffff-66666',
  'ggggg-77777',
  'hhhhh-88888',
  'iiiii-99999',
  'jjjjj-00000',
];

describe('describe helpers', () => {
  it('labels known events and falls back gracefully', () => {
    expect(describeEvent('login.failed')).toEqual({ label: 'Failed sign-in attempt', tone: 'bad' });
    expect(describeEvent('mfa.enabled').label).toBe('Two-factor authentication turned on');
    expect(describeEvent('something.brand_new').label).toBe('Something brand new');
  });
  it('summarises user agents', () => {
    expect(describeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36')).toBe(
      'Chrome on macOS',
    );
    expect(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1')).toBe('Safari on iOS');
    expect(describeUserAgent(null)).toBe('Unknown device');
  });
  it('groups the manual setup key', () => {
    expect(groupSecret('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
  });
});

describe('two-factor authentication', () => {
  it('walks password → QR → code → one-time backup codes', async () => {
    const user = userEvent.setup();
    let enabled = false;
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({ mfaEnabled: enabled }) };
      if (url === '/api/account/mfa/status') return { body: { enabled, backupCodesRemaining: enabled ? 10 : 0 } };
      if (url === '/api/account/sessions') return { body: { data: [] } };
      if (url === '/api/auth/reauth') return { body: { ok: true } };
      if (url === '/api/account/mfa/setup' && init.method === 'POST')
        return { body: { secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/x', qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=' } };
      if (url === '/api/account/mfa/enable' && init.method === 'POST') {
        enabled = true;
        return { body: { backupCodes: CODES, session: session({ mfaEnabled: true }) } };
      }
      return undefined;
    });
    renderApp('/settings?tab=security');
    await user.click(await screen.findByRole('button', { name: 'Turn on' }, { timeout: 5000 }));
    const dlg = await screen.findByRole('dialog', { name: 'Turn on two-factor authentication' });
    await user.type(within(dlg).getByLabelText('Password'), 'correct horse battery');
    await user.click(within(dlg).getByRole('button', { name: 'Continue' }));

    const scan = await screen.findByRole('dialog', { name: 'Set up your authenticator app' });
    expect(within(scan).getByAltText('QR code for your authenticator app')).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/png/),
    );
    expect(within(scan).getByLabelText('Setup key')).toHaveTextContent('JBSW Y3DP EHPK 3PXP');
    await user.type(within(scan).getByLabelText('6-digit code'), '123456');
    await user.click(within(scan).getByRole('button', { name: 'Turn on' }));

    const codes = await screen.findByRole('dialog', { name: 'Save your backup codes' });
    for (const c of CODES) expect(within(codes).getByText(c)).toBeInTheDocument();
    expect(within(codes).getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(within(codes).getByRole('button', { name: /Download as .txt/ })).toBeInTheDocument();
    await user.keyboard('{Escape}'); // cannot be dismissed before confirming
    expect(await screen.findByText('Confirm that you saved this before closing.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Save your backup codes' })).toBeInTheDocument();
    await user.click(within(codes).getByRole('checkbox', { name: 'I saved my backup codes' }));
    await user.click(within(codes).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText(CODES[0]!)).not.toBeInTheDocument());

    expect(m.calls.find((c) => c.url === '/api/auth/reauth')!.body).toEqual({ password: 'correct horse battery' });
    expect(m.calls.find((c) => c.url === '/api/account/mfa/enable')!.body).toEqual({ code: '123456' });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(CODES[0]!);
    expect(await screen.findByText(/unused codes? left/)).toBeInTheDocument(); // status refreshed
  });

  it('keeps the user in the dialog on a wrong code', async () => {
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/account/mfa/status') return { body: { enabled: false, backupCodesRemaining: 0 } };
      if (url === '/api/account/sessions') return { body: { data: [] } };
      if (url === '/api/auth/reauth') return { body: { ok: true } };
      if (url === '/api/account/mfa/setup')
        return { body: { secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://x', qrDataUrl: 'data:image/png;base64,AAAA' } };
      if (url === '/api/account/mfa/enable' && init.method === 'POST')
        return {
          status: 400,
          body: { error: { code: 'mfa_invalid', message: 'That code is not valid.', fields: { code: 'Invalid code' } } },
        };
      return undefined;
    });
    renderApp('/settings?tab=security');
    await user.click(await screen.findByRole('button', { name: 'Turn on' }, { timeout: 5000 }));
    const dlg = await screen.findByRole('dialog');
    await user.type(within(dlg).getByLabelText('Password'), 'pw');
    await user.click(within(dlg).getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('6-digit code'), '000000');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText(/code is not valid/i)).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toBeInTheDocument();
  });
});

describe('password, sessions and activity', () => {
  it('changes the password, then refreshes the session', async () => {
    const user = userEvent.setup();
    let sessions = 0;
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') {
        sessions += 1;
        return { body: session() };
      }
      if (url === '/api/account/mfa/status') return { body: { enabled: false, backupCodesRemaining: 0 } };
      if (url === '/api/account/sessions') return { body: { data: [] } };
      if (url === '/api/account/password' && init.method === 'POST') return { body: session() };
      return undefined;
    });
    renderApp('/settings?tab=security');
    await user.type(await screen.findByLabelText('Current password'), 'old password 12345');
    await user.type(screen.getByLabelText('New password'), 'a brand new passphrase');
    await user.type(screen.getByLabelText('Confirm new password'), 'a brand new passphrase');
    const before = sessions;
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/account/password')).toBe(true));
    expect(m.calls.find((c) => c.url === '/api/account/password')!.body).toEqual({
      currentPassword: 'old password 12345',
      newPassword: 'a brand new passphrase',
    });
    await waitFor(() => expect(sessions).toBeGreaterThan(before));
  });

  it('marks this device and revokes another', async () => {
    const user = userEvent.setup();
    const list = [
      {
        id: 's1',
        current: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastSeenAt: '2026-01-01T00:00:00.000Z',
        ip: '1.2.3.4',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120 Safari/537',
      },
      {
        id: 's2',
        current: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastSeenAt: '2026-01-01T00:00:00.000Z',
        ip: '5.6.7.8',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605',
      },
    ];
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/account/mfa/status') return { body: { enabled: false, backupCodesRemaining: 0 } };
      if (url === '/api/account/sessions' && (init.method ?? 'GET') === 'GET') return { body: { data: list } };
      if (url === '/api/account/sessions/s2' && init.method === 'DELETE') return { body: { ok: true } };
      return undefined;
    });
    renderApp('/settings?tab=security');
    expect(await screen.findByText('This device')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Sign out (Safari|Chrome)/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /Sign out Safari on iOS/ }));
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Sign out device' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'DELETE' && c.url === '/api/account/sessions/s2')).toBe(true));
  });

  it('renders the activity timeline with human labels and an unknown type', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/account/activity')
        return {
          body: {
            data: [
              { id: '1', type: 'login.success', createdAt: '2026-01-01T00:00:00.000Z', ip: '1.1.1.1', userAgent: null },
              { id: '2', type: 'password.changed', createdAt: '2026-01-01T00:00:00.000Z', ip: null, userAgent: null },
              { id: '3', type: 'brand.new_thing', createdAt: '2026-01-01T00:00:00.000Z', ip: null, userAgent: null },
            ],
          },
        };
      return undefined;
    });
    renderApp('/settings?tab=activity');
    expect(await screen.findByText('Signed in')).toBeInTheDocument();
    expect(screen.getByText('Password changed')).toBeInTheDocument();
    expect(screen.getByText('Brand new thing')).toBeInTheDocument();
  });

  it('saves the profile', async () => {
    const user = userEvent.setup();
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/account/profile' && init.method === 'PATCH') return { body: { user: session({ firstName: 'Augusta' }).user } };
      return undefined;
    });
    renderApp('/settings');
    const first = await screen.findByLabelText('First name');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await user.clear(first);
    await user.type(first, 'Augusta');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/account/profile')).toBe(true));
    expect(m.calls.find((c) => c.url === '/api/account/profile')!.body).toEqual({
      firstName: 'Augusta',
      lastName: 'Lovelace',
      phone: '+14155550134',
    });
    expect(screen.getByLabelText('Email address')).toHaveAttribute('readonly');
  });
});
