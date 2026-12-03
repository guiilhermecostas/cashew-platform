import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_PERMISSIONS, closePermissions, type StaffPermission } from '@cashew/shared';
import { renderApp } from '../../test/helpers';
import { apiError, inFuture, mockStaffApi, staffMember, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const TOKEN = 'B'.repeat(43);
const me = (perms: readonly StaffPermission[] = STAFF_PERMISSIONS) => ({
  'GET /api/admin/auth/session': { body: staffSession('admin', { permissions: [...perms], stepUpUntil: inFuture() }) },
});
const sam = staffMember({ id: 'stf_1', email: 'sam@cash.ew', name: 'Sam Reviewer', role: 'admin', permissions: [...STAFF_PERMISSIONS] });
const lee = staffMember(); // a support member
const openReset = { status: 'pending', expiresAt: '2099-04-08T10:00:00.000Z', lastSentAt: '2099-04-07T10:00:00.000Z' };
const rita = staffMember({
  id: 'stf_3',
  email: 'rita@cash.ew',
  name: 'Rita Finance',
  role: 'custom',
  permissions: closePermissions(['payments:read']),
  signInReset: openReset,
});
const team = (extra: Routes = {}, members: unknown[] = [sam, lee, rita]): Routes => ({
  ...me(),
  'GET /api/admin/staff': { body: { data: members } },
  'GET /api/admin/staff/invites': { body: { data: [] } },
  ...extra,
});
const type = (el: HTMLElement, v: string) => userEvent.type(el, v, { delay: null });
const click = (el: HTMLElement) => userEvent.click(el);

describe('Team › reset sign-in', () => {
  it('offers "Reset sign-in" for an active member, and "Send link again" / "Cancel reset" (with a status badge) for one whose reset is open; never for yourself', async () => {
    mockStaffApi(team());
    renderApp('/admin/team');
    await screen.findByText('Rita Finance');
    expect(screen.getByRole('button', { name: 'Reset the sign-in of Lee Support' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset the sign-in of Sam Reviewer' })).not.toBeInTheDocument();
    const row = screen.getByText('Rita Finance').closest('tr')!;
    expect(within(row).getByText('Sign-in reset pending')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Send the reset link again to Rita Finance' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Cancel the sign-in reset of Rita Finance' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Reset the sign-in of/ })).not.toBeInTheDocument();
  });

  it('says when the link ran out of time, and does not offer a reset for a disabled member', async () => {
    const expired = { ...rita, signInReset: { ...openReset, status: 'expired' } };
    const off = staffMember({ id: 'stf_4', email: 'off@cash.ew', name: 'Olga Off', disabledAt: '2026-04-06T10:00:00.000Z' });
    mockStaffApi(team({}, [sam, expired, off]));
    renderApp('/admin/team');
    await screen.findByText('Rita Finance');
    expect(screen.getByText('Reset link expired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset the sign-in of Olga Off' })).not.toBeInTheDocument();
  });

  it('starts a reset with a fresh authenticator code, explains what happens, and confirms that the e-mail went out (no secret is shown)', async () => {
    let body: Record<string, unknown> | null = null;
    const m = mockStaffApi(
      team({
        'POST /api/admin/staff/stf_2/reset': (_u, b) => {
          body = b as Record<string, unknown>;
          return { status: 201, body: { member: { ...lee, signInReset: openReset }, emailSent: true } };
        },
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Reset the sign-in of Lee Support' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset sign-in for Lee Support?' });
    expect(within(dialog).getByText(/signed out everywhere/)).toBeInTheDocument();
    expect(within(dialog).getByText(/lee@cash\.ew/)).toBeInTheDocument();
    await type(within(dialog).getByLabelText(/Your authenticator code/), '123456');
    await click(within(dialog).getByRole('button', { name: 'Reset sign-in' }));
    expect(await screen.findByText('Sign-in reset started')).toBeInTheDocument();
    expect(body).toEqual({ totpCode: '123456' });
    expect(m.calls.some((c) => c.url.endsWith('/staff') && (c.method ?? 'GET') === 'GET')).toBe(true);
    expect(document.body.textContent).not.toMatch(/token|secret/i);
  });

  it('asks for the code before sending anything, and a wrong code stays in the dialog with the field emptied', async () => {
    const m = mockStaffApi(
      team({ 'POST /api/admin/staff/stf_2/reset': apiError(401, 'mfa_invalid', 'That code is not valid. Try again.') }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Reset the sign-in of Lee Support' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset sign-in for Lee Support?' });
    await click(within(dialog).getByRole('button', { name: 'Reset sign-in' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/stf_2/reset'))).toBe(false);
    const code = within(dialog).getByLabelText(/Your authenticator code/);
    await type(code, '000000');
    await click(within(dialog).getByRole('button', { name: 'Reset sign-in' }));
    expect(await within(dialog).findByText('That code is not valid. Try again.')).toBeInTheDocument();
    expect(code).toHaveValue('');
    expect(screen.getByRole('dialog', { name: 'Reset sign-in for Lee Support?' })).toBeInTheDocument();
  });

  it('tells the person when the reset started but the e-mail could not be sent, and points to "Send link again"', async () => {
    mockStaffApi(
      team({
        'POST /api/admin/staff/stf_2/reset': { status: 201, body: { member: { ...lee, signInReset: openReset }, emailSent: false } },
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Reset the sign-in of Lee Support' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset sign-in for Lee Support?' });
    await type(within(dialog).getByLabelText(/Your authenticator code/), '123456');
    await click(within(dialog).getByRole('button', { name: 'Reset sign-in' }));
    expect(await screen.findByText('Reset started, e-mail not sent')).toBeInTheDocument();
    expect(screen.getByText(/Use “Send link again” on their row/)).toBeInTheDocument();
  });

  it('sends the link again and cancels a reset, each after a confirmation', async () => {
    const sent: string[] = [];
    mockStaffApi(
      team({
        'POST /api/admin/staff/stf_3/reset/resend': () => (sent.push('resend'), { body: { member: rita, emailSent: true } }),
        'DELETE /api/admin/staff/stf_3/reset': () => (sent.push('cancel'), { body: { ...rita, signInReset: null } }),
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Send the reset link again to Rita Finance' }));
    const again = await screen.findByRole('dialog', { name: 'Send the reset link again?' });
    expect(sent).toEqual([]); // nothing before the confirmation
    await click(within(again).getByRole('button', { name: 'Send link again' }));
    expect(await screen.findByText('Reset link sent again')).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Cancel the sign-in reset of Rita Finance' }));
    const cancel = await screen.findByRole('dialog', { name: 'Cancel this reset?' });
    await click(within(cancel).getByRole('button', { name: 'Cancel reset' }));
    expect(await screen.findByText('Reset cancelled')).toBeInTheDocument();
    expect(sent).toEqual(['resend', 'cancel']);
  });
});

describe('the sign-in page', () => {
  it('tells a member who lost their password or authenticator what to do', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') });
    renderApp('/admin/login');
    expect(await screen.findByText(/Ask an administrator to reset your sign-in/)).toBeInTheDocument();
  });
});

describe('the reset page (/admin/reset)', () => {
  const start = {
    email: 'rita@cash.ew',
    name: 'Rita Finance',
    expiresAt: '2099-04-08T10:00:00.000Z',
    enrolment: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP', qr: 'data:image/png;base64,AAAA' },
  };
  const signedOut = { 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') };

  it('removes the token from the address bar at once, then a new password, the NEW authenticator, and done; nothing is kept on the page', async () => {
    let sent: Record<string, unknown> | null = null;
    const m = mockStaffApi({
      ...signedOut,
      'POST /api/admin/resets/start': { body: start },
      'POST /api/admin/resets/complete': (_u, b) => {
        sent = b as Record<string, unknown>;
        return { body: { ok: true, email: 'rita@cash.ew' } };
      },
    });
    const { router } = renderApp(`/admin/reset#token=${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Set up your sign-in again' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    expect(router.state.location.search).toBe('');
    expect(m.calls.find((c) => c.url.endsWith('/resets/start'))!.body).toEqual({ token: TOKEN });
    expect(screen.getByText(/rita@cash\.ew/)).toBeInTheDocument();

    await type(screen.getByLabelText('New password'), 'violet-lantern-orbit-42');
    await click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByAltText('QR code for your authenticator app')).toHaveAttribute('src', start.enrolment.qr);
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await type(screen.getByLabelText('Authenticator code'), '123456');
    await click(screen.getByRole('button', { name: 'Save my new sign-in' }));

    expect(await screen.findByText('Your password and authenticator were replaced')).toBeInTheDocument();
    expect(sent).toEqual({ token: TOKEN, password: 'violet-lantern-orbit-42', code: '123456' });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/admin/login');
    expect(document.body.textContent).not.toContain('violet-lantern');
  });

  it('refuses a weak password before the authenticator step', async () => {
    mockStaffApi({ ...signedOut, 'POST /api/admin/resets/start': { body: start } });
    renderApp(`/admin/reset#token=${TOKEN}`);
    await type(await screen.findByLabelText('New password'), 'short');
    await click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Use at least 12 characters')).toBeInTheDocument();
    expect(screen.queryByAltText('QR code for your authenticator app')).not.toBeInTheDocument();
  });

  it('a wrong code stays on the authenticator step with the field emptied', async () => {
    mockStaffApi({
      ...signedOut,
      'POST /api/admin/resets/start': { body: start },
      'POST /api/admin/resets/complete': apiError(400, 'mfa_invalid', 'That code is not valid. Try again.'),
    });
    renderApp(`/admin/reset#token=${TOKEN}`);
    await type(await screen.findByLabelText('New password'), 'violet-lantern-orbit-42');
    await click(screen.getByRole('button', { name: 'Continue' }));
    const code = await screen.findByLabelText('Authenticator code');
    await type(code, '000000');
    await click(screen.getByRole('button', { name: 'Save my new sign-in' }));
    expect(await screen.findByText('That code is not valid. Try again.')).toBeInTheDocument();
    expect(code).toHaveValue('');
  });

  it('a link that became invalid while the member was typing shows the plain page', async () => {
    mockStaffApi({
      ...signedOut,
      'POST /api/admin/resets/start': { body: start },
      'POST /api/admin/resets/complete': apiError(400, 'token_invalid', 'x'),
    });
    renderApp(`/admin/reset#token=${TOKEN}`);
    await type(await screen.findByLabelText('New password'), 'violet-lantern-orbit-42');
    await click(screen.getByRole('button', { name: 'Continue' }));
    await type(await screen.findByLabelText('Authenticator code'), '123456');
    await click(screen.getByRole('button', { name: 'Save my new sign-in' }));
    expect(await screen.findByText('This reset link cannot be used')).toBeInTheDocument();
  });

  it.each([
    [
      'a link that was used, replaced, cancelled or has expired',
      { 'POST /api/admin/resets/start': apiError(400, 'token_invalid', 'x') },
      `#token=${TOKEN}`,
    ],
    ['a link without a token', {}, ''],
    ['a token of the wrong shape', {}, '#token=abc'],
    ['a token in the query string (not accepted)', {}, `?token=${TOKEN}`],
  ])('%s shows the same plain page and never says why', async (_n, routes, tail) => {
    const m = mockStaffApi({ ...signedOut, ...routes });
    renderApp(`/admin/reset${tail}`);
    expect(await screen.findByText('This reset link cannot be used')).toBeInTheDocument();
    if (!tail.includes(TOKEN) || tail.startsWith('?')) expect(m.calls.some((c) => c.url.endsWith('/resets/start'))).toBe(false); // nothing is even sent
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeInTheDocument();
  });
});
