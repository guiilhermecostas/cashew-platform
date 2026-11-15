import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FULL_ACCESS_CONFIRMATION, STAFF_PERMISSIONS, closePermissions, type StaffPermission } from '@cashew/shared';
import { renderApp } from '../../test/helpers';
import { apiError, inFuture, mockStaffApi, staffInvite, staffMember, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const TOKEN = 'A'.repeat(43);
const me = (perms: readonly StaffPermission[] = STAFF_PERMISSIONS) => ({
  'GET /api/admin/auth/session': {
    body: staffSession('admin', { permissions: [...perms], stepUpUntil: inFuture() }),
  },
});
const sam = staffMember({ id: 'stf_1', email: 'sam@cash.ew', name: 'Sam Reviewer', role: 'admin', permissions: [...STAFF_PERMISSIONS] });
const lee = staffMember();
const rita = staffMember({
  id: 'stf_3',
  email: 'rita@cash.ew',
  name: 'Rita Finance',
  role: 'custom',
  permissions: closePermissions(['payments:read', 'fees:read', 'audit:read', 'payouts:read']),
});
const team = (invites: unknown[] = [], extra: Routes = {}, perms?: readonly StaffPermission[]): Routes => ({
  ...me(perms),
  'GET /api/admin/staff': { body: { data: [sam, lee, rita] } },
  'GET /api/admin/staff/invites': { body: { data: invites } },
  ...extra,
});
const type = (el: HTMLElement, v: string) => userEvent.type(el, v, { delay: null });
const click = (el: HTMLElement) => userEvent.click(el);

describe('Team › Members', () => {
  it('shows what each person can do at a glance: full access as a badge, the rest as the first permissions and a count', async () => {
    mockStaffApi(team());
    renderApp('/admin/team');
    await screen.findByText('Rita Finance');
    const table = screen.getByRole('table', { name: 'Staff members' });
    expect(within(table).getByText('Full access')).toBeInTheDocument();
    const row = within(table).getByText('Rita Finance').closest('tr')!;
    expect(within(row).getByText('View payments')).toBeInTheDocument();
    expect(within(row).getByText(/^\+\d+ more$/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Members' })).toHaveAttribute('aria-selected', 'true');
  });

  it('hides Edit access and Disable for yourself and for anyone whose access is above yours', async () => {
    mockStaffApi(team([], {}, closePermissions(['staff:manage', 'payments:read', 'fees:read', 'audit:read', 'payouts:read'])));
    renderApp('/admin/team');
    await screen.findByText('Rita Finance');
    expect(screen.queryByRole('button', { name: /Edit access of Sam/ })).not.toBeInTheDocument(); // yourself
    expect(screen.getAllByText('Higher access').length).toBeGreaterThan(0); // a full-access member
    expect(screen.getByRole('button', { name: 'Edit access of Rita Finance' })).toBeInTheDocument();
  });

  it('changes access: the same picker, the typed word for full access, and a fresh authenticator code', async () => {
    let body: Record<string, unknown> | null = null;
    const m = mockStaffApi(
      team([], {
        'PATCH /api/admin/staff/stf_3/permissions': (_u, b) => {
          body = b as Record<string, unknown>;
          return { body: { ...rita, role: 'admin', permissions: [...STAFF_PERMISSIONS] } };
        },
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Edit access of Rita Finance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit access for Rita Finance' });
    await click(within(dialog).getByRole('button', { name: 'Full access' }));
    await click(within(dialog).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(within(dialog).getAllByText(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`)).toHaveLength(2)); // the label and the error
    expect(m.calls.some((c) => c.method === 'PATCH')).toBe(false); // nothing sent before the word and the code
    await type(within(dialog).getByLabelText(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`), 'FULL ACCESS');
    await type(within(dialog).getByLabelText('Your authenticator code'), '123456');
    await click(within(dialog).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({ totpCode: '123456', confirmFullAccess: 'FULL ACCESS' });
    expect((body as unknown as { permissions: string[] }).permissions).toHaveLength(STAFF_PERMISSIONS.length);
    expect(await screen.findByText('Access updated')).toBeInTheDocument();
  });

  it('a wrong code is explained next to the code field, and the field is emptied', async () => {
    mockStaffApi(
      team([], {
        'PATCH /api/admin/staff/stf_3/permissions': apiError(401, 'mfa_invalid', 'That code is not valid. Try again.'),
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Edit access of Rita Finance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit access for Rita Finance' });
    const code = within(dialog).getByLabelText('Your authenticator code');
    await type(code, '000000');
    await click(within(dialog).getByRole('button', { name: 'Save access' }));
    expect((await within(dialog).findAllByText('That code is not valid. Try again.')).length).toBeGreaterThan(0);
    expect(code).toHaveValue('');
  });
});

describe('Team › Invitations', () => {
  it('lists invitations with their status, who invited, and Resend / Revoke only while they can still be used', async () => {
    mockStaffApi(
      team([
        staffInvite(),
        staffInvite({ id: 'inv_BBBBBBBBBBBBBBBBBBBB', email: 'done@cash.ew', status: 'accepted', acceptedAt: '2026-04-06T10:00:00.000Z' }),
        staffInvite({ id: 'inv_CCCCCCCCCCCCCCCCCCCC', email: 'gone@cash.ew', status: 'revoked' }),
      ]),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('tab', { name: 'Invitations (1)' }));
    const table = await screen.findByRole('table', { name: 'Invitations' });
    expect(within(table).getByText('rita@cash.ew')).toBeInTheDocument();
    expect(within(table).getByText('Pending')).toBeInTheDocument();
    expect(within(table).getByText('Accepted')).toBeInTheDocument();
    expect(within(table).getByText('Revoked')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Resend the invitation to rita@cash.ew' })).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /done@cash.ew/ })).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /gone@cash.ew/ })).not.toBeInTheDocument();
  });

  it('revokes an invitation after a confirmation', async () => {
    let revoked = false;
    const m = mockStaffApi(
      team([staffInvite()], {
        'DELETE /api/admin/staff/invites/inv_AAAAAAAAAAAAAAAAAAAA': () => {
          revoked = true;
          return { body: staffInvite({ status: 'revoked' }) };
        },
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('tab', { name: 'Invitations (1)' }));
    await click(await screen.findByRole('button', { name: 'Revoke the invitation to rita@cash.ew' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke this invitation?' });
    await click(within(dialog).getByRole('button', { name: 'Revoke invitation' }));
    await waitFor(() => expect(revoked).toBe(true));
    expect(m.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect(await screen.findByText('Invitation revoked')).toBeInTheDocument();
  });

  it('resends an invitation (a new link; the old one stops working)', async () => {
    const m = mockStaffApi(
      team([staffInvite()], {
        'POST /api/admin/staff/invites/inv_AAAAAAAAAAAAAAAAAAAA/resend': { body: { ...staffInvite(), sendCount: 2, emailSent: true } },
      }),
    );
    renderApp('/admin/team');
    await click(await screen.findByRole('tab', { name: 'Invitations (1)' }));
    await click(await screen.findByRole('button', { name: 'Resend the invitation to rita@cash.ew' }));
    const dialog = await screen.findByRole('dialog', { name: 'Resend this invitation?' });
    expect(within(dialog).getByText(/earlier link stops working/)).toBeInTheDocument();
    await click(within(dialog).getByRole('button', { name: 'Resend invitation' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/resend'))).toBe(true));
  });
});

describe('Invite a member', () => {
  const open = async () => {
    renderApp('/admin/team');
    await click(await screen.findByRole('button', { name: 'Invite a member' }));
    return screen.findByRole('dialog', { name: 'Invite a team member' });
  };
  const checkbox = (d: HTMLElement, name: string) => within(d).getByRole('checkbox', { name });

  it('asks for the e-mail and at least one permission before anything is sent', async () => {
    const m = mockStaffApi(team());
    const d = await open();
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    expect(await within(d).findByText('Enter the e-mail address of the person to invite')).toBeInTheDocument();
    expect(within(d).getByText('Choose at least one permission')).toBeInTheDocument();
    expect(within(d).getByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('ticking a permission also ticks what it needs; unticking what is needed also unticks what depends on it, and says so', async () => {
    mockStaffApi(team());
    const d = await open();
    await click(checkbox(d, 'Approve payout wallets'));
    expect(checkbox(d, 'View payout wallets')).toBeChecked();
    expect(checkbox(d, 'View merchants')).toBeChecked();
    await click(checkbox(d, 'View merchants'));
    expect(checkbox(d, 'Approve payout wallets')).not.toBeChecked();
    expect(checkbox(d, 'Review verifications')).not.toBeChecked();
    expect(within(d).getByText(/Also removed, because it needs this/)).toBeInTheDocument();
  });

  it('sends the e-mail, the permissions and a fresh code; shows that the e-mail went out and never a link', async () => {
    const m = mockStaffApi(
      team([], {
        'POST /api/admin/staff/invites': {
          body: { ...staffInvite({ email: 'new@cash.ew', permissions: ['payments:read'] }), emailSent: true },
        },
      }),
    );
    const d = await open();
    await type(within(d).getByLabelText(/E-mail address/), 'New@Cash.ew');
    await click(checkbox(d, 'View payments'));
    await type(within(d).getByLabelText('Your authenticator code'), '654321');
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    expect(await within(d).findByText('Invitation sent')).toBeInTheDocument();
    const call = m.calls.find((c) => c.method === 'POST' && c.url === '/api/admin/staff/invites')!;
    expect(call.body).toEqual({ email: 'New@Cash.ew'.toLowerCase(), permissions: ['payments:read'], totpCode: '654321' });
    expect(within(d).queryByText(/token|#/)).not.toBeInTheDocument();
    expect(within(d).getByText(/expires in 72 hours/)).toBeInTheDocument();
  });

  it('selecting every permission is full access: it says so and needs the typed word before it is sent', async () => {
    const m = mockStaffApi(
      team([], {
        'POST /api/admin/staff/invites': {
          body: { ...staffInvite({ permissions: [...STAFF_PERMISSIONS], role: 'admin' }), emailSent: true },
        },
      }),
    );
    const d = await open();
    await type(within(d).getByLabelText(/E-mail address/), 'boss@cash.ew');
    for (const box of within(d).getAllByRole('checkbox')) if (!(box as HTMLInputElement).checked) await click(box);
    expect(within(d).getByText(/do everything an administrator can/)).toBeInTheDocument();
    await type(within(d).getByLabelText('Your authenticator code'), '111111');
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(within(d).getAllByText(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`)).toHaveLength(2)); // the label and the error
    expect(m.calls.some((c) => c.method === 'POST' && c.url === '/api/admin/staff/invites')).toBe(false);
    await type(within(d).getByLabelText(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`), 'FULL ACCESS');
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    await within(d).findByText('Invitation sent');
    const sent = m.calls.find((c) => c.method === 'POST' && c.url === '/api/admin/staff/invites')!.body as Record<string, unknown>;
    expect(sent.confirmFullAccess).toBe('FULL ACCESS');
    expect(sent.permissions).toHaveLength(STAFF_PERMISSIONS.length);
  });

  it('the preset Full access does the same as ticking everything', async () => {
    mockStaffApi(team());
    const d = await open();
    await click(within(d).getByRole('button', { name: 'Full access' }));
    expect(
      within(d)
        .getAllByRole('checkbox')
        .every((b) => (b as HTMLInputElement).checked),
    ).toBe(true);
  });

  it('does not offer what the person inviting does not hold', async () => {
    mockStaffApi(team([], {}, closePermissions(['staff:manage', 'payments:read'])));
    const d = await open();
    expect(checkbox(d, 'Change fees')).toBeDisabled();
    expect(checkbox(d, 'View payments')).toBeEnabled();
    expect(within(d).queryByRole('button', { name: 'Full access' })).not.toBeInTheDocument();
  });

  it('tells you when the invitation exists but its e-mail could not be sent', async () => {
    mockStaffApi(team([], { 'POST /api/admin/staff/invites': { body: { ...staffInvite(), emailSent: false } } }));
    const d = await open();
    await type(within(d).getByLabelText(/E-mail address/), 'new@cash.ew');
    await click(checkbox(d, 'View payments'));
    await type(within(d).getByLabelText('Your authenticator code'), '654321');
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    expect(await within(d).findByText(/could not be sent/)).toBeInTheDocument();
  });

  it('shows the server’s reason (duplicate invitation) and empties the code after a wrong one', async () => {
    let n = 0;
    mockStaffApi(
      team([], {
        'POST /api/admin/staff/invites': () =>
          n++ === 0
            ? apiError(409, 'conflict', 'There is already an open invitation for this e-mail address.')
            : apiError(401, 'mfa_invalid', 'That code is not valid. Try again.'),
      }),
    );
    const d = await open();
    await type(within(d).getByLabelText(/E-mail address/), 'new@cash.ew');
    await click(checkbox(d, 'View payments'));
    const code = within(d).getByLabelText('Your authenticator code');
    await type(code, '654321');
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    expect(await within(d).findByText('There is already an open invitation for this e-mail address.')).toBeInTheDocument();
    await type(code, '654321');
    await click(within(d).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(code).toHaveValue(''));
  });

  it('forgets everything when closed', async () => {
    mockStaffApi(team());
    const d = await open();
    await type(within(d).getByLabelText(/E-mail address/), 'secret-person@cash.ew');
    await click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await click(screen.getAllByRole('button', { name: 'Invite a member' })[0]!);
    const again = await screen.findByRole('dialog', { name: 'Invite a team member' });
    expect(within(again).getByLabelText(/E-mail address/)).toHaveValue('');
  });
});

describe('the invitation page (/admin/invite)', () => {
  const start = {
    email: 'new@cash.ew',
    invitedBy: 'Sam Reviewer',
    role: 'custom',
    permissions: ['payments:read'],
    expiresAt: '2099-04-08T10:00:00.000Z',
    enrolment: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP', qr: 'data:image/png;base64,AAAA' },
  };
  const signedOut = { 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') };

  it('removes the token from the address bar at once and walks through name and password, authenticator, and done', async () => {
    let accepted: Record<string, unknown> | null = null;
    const m = mockStaffApi({
      ...signedOut,
      'POST /api/admin/invites/start': { body: start },
      'POST /api/admin/invites/accept': (_u, b) => {
        accepted = b as Record<string, unknown>;
        return { body: { ok: true, email: 'new@cash.ew' } };
      },
    });
    const { router } = renderApp(`/admin/invite#token=${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Join the team' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    expect(router.state.location.search).toBe('');
    expect(m.calls.find((c) => c.url.endsWith('/invites/start'))!.body).toEqual({ token: TOKEN });
    expect(screen.getByText(/new@cash.ew/)).toBeInTheDocument();
    expect(screen.getByText(/Sam Reviewer/)).toBeInTheDocument();

    await type(screen.getByLabelText('Full name'), 'Nina Newcomer');
    await type(screen.getByLabelText('Password'), 'violet-lantern-orbit-42');
    await click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByAltText('QR code for your authenticator app')).toHaveAttribute('src', start.enrolment.qr);
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await type(screen.getByLabelText('Authenticator code'), '123456');
    await click(screen.getByRole('button', { name: 'Create my account' }));

    expect(await screen.findByText('You joined the team')).toBeInTheDocument();
    expect(accepted).toEqual({ token: TOKEN, name: 'Nina Newcomer', password: 'violet-lantern-orbit-42', code: '123456' });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/admin/login');
    expect(document.body.textContent).not.toContain('violet-lantern');
  });

  it('refuses a weak password before the authenticator step', async () => {
    mockStaffApi({ ...signedOut, 'POST /api/admin/invites/start': { body: start } });
    renderApp(`/admin/invite#token=${TOKEN}`);
    await screen.findByLabelText('Full name');
    await type(screen.getByLabelText('Full name'), 'Nina Newcomer');
    await type(screen.getByLabelText('Password'), 'short');
    await click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Use at least 12 characters')).toBeInTheDocument();
    expect(screen.queryByAltText('QR code for your authenticator app')).not.toBeInTheDocument();
  });

  it('a wrong code stays on the authenticator step with the field emptied', async () => {
    mockStaffApi({
      ...signedOut,
      'POST /api/admin/invites/start': { body: start },
      'POST /api/admin/invites/accept': apiError(400, 'mfa_invalid', 'That code is not valid. Try again.'),
    });
    renderApp(`/admin/invite#token=${TOKEN}`);
    await type(await screen.findByLabelText('Full name'), 'Nina Newcomer');
    await type(screen.getByLabelText('Password'), 'violet-lantern-orbit-42');
    await click(screen.getByRole('button', { name: 'Continue' }));
    const code = await screen.findByLabelText('Authenticator code');
    await type(code, '000000');
    await click(screen.getByRole('button', { name: 'Create my account' }));
    expect(await screen.findByText('That code is not valid. Try again.')).toBeInTheDocument();
    expect(code).toHaveValue('');
  });

  it.each([
    [
      'a link that was used, revoked or has expired',
      { 'POST /api/admin/invites/start': apiError(400, 'token_invalid', 'x') },
      `#token=${TOKEN}`,
    ],
    ['a link without a token', {}, ''],
    ['a token of the wrong shape', {}, '#token=abc'],
  ])('%s shows the same plain page and never says why', async (_n, routes, hash) => {
    const m = mockStaffApi({ ...signedOut, ...routes });
    renderApp(`/admin/invite${hash}`);
    expect(await screen.findByText('This invitation link cannot be used')).toBeInTheDocument();
    if (!hash || hash === '#token=abc') expect(m.calls.some((c) => c.url.endsWith('/invites/start'))).toBe(false); // nothing is even sent
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeInTheDocument();
  });

  it('a token in the query string is not accepted for invitations', async () => {
    const m = mockStaffApi({ ...signedOut });
    renderApp(`/admin/invite?token=${TOKEN}`);
    expect(await screen.findByText('This invitation link cannot be used')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/invites/start'))).toBe(false);
  });

  it('never names the card processor', async () => {
    mockStaffApi({ ...signedOut, 'POST /api/admin/invites/start': { body: start } });
    renderApp(`/admin/invite#token=${TOKEN}`);
    await screen.findByLabelText('Full name');
    expect(document.body.textContent).not.toMatch(/stripe|eaglepay|processor/i);
  });
});
