import { useState } from 'react';
import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FULL_ACCESS_CONFIRMATION, TEAM_PERMISSIONS, TEAM_PRESETS, type TeamPermission } from '@cashew/shared';
import { memberSession, mockApi, renderApp, session } from '../../test/helpers';
import { accessBody, emptyAccessForm, explainAccessError, validateAccessForm } from './accessForm';
import { PermissionPicker, accessSummary } from './PermissionPicker';
import { ApiError } from '../../lib/api';

// The first test of the file loads the Settings chunk cold (many modules to transform): generous waits, like the other Settings tests.
configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });
// Settings is a lazy chunk with many modules: load it once up front, so no test pays for it (a loaded CI machine would otherwise time out).
beforeAll(async () => {
  await import('../settings/SettingsPage');
}, 180_000);
afterEach(() => vi.unstubAllGlobals());

const analyst = TEAM_PRESETS.find((p) => p.id === 'analyst')!.permissions;
const AT = '2026-03-01T10:00:00.000Z';
const owner = {
  id: 'usr_owner00000000000001',
  email: 'ada@example.com',
  name: 'Ada Lovelace',
  role: 'owner',
  label: 'Owner',
  permissions: [...TEAM_PERMISSIONS],
  you: true,
  mfaEnabled: true,
  joinedAt: AT,
  lastLoginAt: AT,
};
const rita = {
  id: 'usr_rita000000000000001',
  email: 'rita@example.com',
  name: 'Rita Almeida',
  role: 'member',
  label: 'Analyst',
  permissions: [...analyst],
  you: false,
  mfaEnabled: false,
  joinedAt: AT,
  lastLoginAt: null,
};
const invite = {
  id: 'inv_invite0000000000001',
  email: 'new.dev@example.com',
  permissions: ['payments:read', 'api_keys:manage'],
  role: 'member',
  label: 'Custom',
  status: 'pending',
  invitedBy: 'Ada Lovelace',
  createdAt: AT,
  lastSentAt: AT,
  sendCount: 1,
  expiresAt: '2099-03-04T10:00:00.000Z',
  acceptedAt: null,
};
const overview = (over: Record<string, unknown> = {}) => ({
  members: [owner, rita],
  invites: [invite],
  limits: { maxMembers: 25, maxPendingInvites: 20 },
  ...over,
});

/** The Team tab of an owner (or of whoever `who` is), with the server's answers written by the test. */
function team(
  opts: {
    mfa?: boolean;
    who?: ReturnType<typeof session>;
    data?: unknown;
    post?: (url: string, body: unknown) => { status?: number; body?: unknown };
  } = {},
) {
  const who = opts.who ?? session({ mfaEnabled: opts.mfa ?? true });
  const m = mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: who };
    if (url === '/api/team') return { body: opts.data ?? overview() };
    if (init.method && init.method !== 'GET' && opts.post) return opts.post(url, init.body ? JSON.parse(String(init.body)) : undefined);
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });
  renderApp('/settings?tab=team');
  return m;
}

describe('the access picker', () => {
  function Harness({ initial = [], allowed }: { initial?: TeamPermission[]; allowed?: TeamPermission[] }) {
    const [v, setV] = useState<TeamPermission[]>(initial);
    return (
      <>
        <PermissionPicker value={v} onChange={setV} {...(allowed ? { allowed } : {})} />
        <span data-testid="value">{v.join(',')}</span>
      </>
    );
  }
  const value = () => screen.getByTestId('value').textContent!.split(',').filter(Boolean);

  it('ticking a permission also ticks what it needs', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('checkbox', { name: /Refund payments/ }));
    expect(value()).toEqual(['payments:read', 'payments:refund']);
    expect(screen.getByRole('checkbox', { name: /View payments/ })).toBeChecked();
    expect(screen.getByText(/Includes: View payments/)).toBeInTheDocument();
  });

  it('unticking something also unticks what needs it, and says so', async () => {
    render(<Harness initial={['payments:read', 'payments:refund', 'reports:read']} />);
    await userEvent.click(screen.getByRole('checkbox', { name: /View payments/ }));
    expect(value()).toEqual(['reports:read']);
    expect(screen.getByRole('status')).toHaveTextContent('Also removed, because it needs this: Refund payments');
  });

  it('withdrawing needs balances and wallets; a preset fills the list', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('checkbox', { name: /Request withdrawals/ }));
    expect(value()).toEqual(['balances:read', 'payouts:request', 'wallets:read']);
    await userEvent.click(screen.getByRole('button', { name: 'Analyst' }));
    expect(value()).toEqual([...analyst]);
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(value()).toEqual([]);
  });

  it('marks the sensitive permissions with a text tag, and nothing else', () => {
    render(<Harness />);
    const refund = screen.getByRole('checkbox', { name: /Refund payments/ });
    expect(refund.closest('.check')).toHaveTextContent('Sensitive');
    expect(screen.getByRole('checkbox', { name: /View payments/ }).closest('.check')).not.toHaveTextContent('Sensitive');
  });

  it('shows the full-access warning, and a person who lacks a permission cannot hand it out', async () => {
    const { unmount } = render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Full access' }));
    expect(value()).toHaveLength(TEAM_PERMISSIONS.length);
    expect(screen.getByText(/everything on the account except being its owner/)).toBeInTheDocument();
    unmount();

    render(<Harness allowed={['payments:read', 'balances:read']} />);
    expect(screen.queryByRole('button', { name: 'Full access' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Refund payments/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /View payments/ })).toBeEnabled();
  });

  it('summarises in words', () => {
    expect(accessSummary([])).toMatch(/choose at least one/);
    expect(accessSummary(['payments:refund'])).toBe('View payments, Refund payments');
    expect(accessSummary([...TEAM_PERMISSIONS])).toMatch(/Full access/);
  });
});

describe('the access form', () => {
  it('asks for an address, a permission and the code; full access also needs the typed word', () => {
    const f = emptyAccessForm();
    expect(validateAccessForm(f, { needEmail: true })).toEqual({
      email: 'Enter the e-mail address of the person to invite',
      permissions: 'Choose at least one permission',
      code: 'Enter the 6-digit code from your authenticator app',
    });
    expect(validateAccessForm({ ...f, email: 'nope' }, { needEmail: true }).email).toBe('Enter a valid e-mail address');
    const full = { ...emptyAccessForm([...TEAM_PERMISSIONS]), code: '123456' };
    expect(validateAccessForm(full, { needEmail: false }).confirm).toBe(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`);
    expect(validateAccessForm({ ...full, confirm: ` ${FULL_ACCESS_CONFIRMATION} ` }, { needEmail: false })).toEqual({});
  });

  it('sends the typed word only for full access', () => {
    expect(accessBody({ ...emptyAccessForm(['payments:read']), code: ' 123456 ', confirm: 'x' })).toEqual({
      permissions: ['payments:read'],
      totpCode: '123456',
    });
    expect(accessBody({ ...emptyAccessForm([...TEAM_PERMISSIONS]), code: '123456', confirm: FULL_ACCESS_CONFIRMATION })).toMatchObject({
      confirmFullAccess: FULL_ACCESS_CONFIRMATION,
    });
  });

  it('maps a refusal to the right field', () => {
    const wrong = explainAccessError(
      new ApiError(400, 'code_invalid', 'That code is not correct.', { totpCode: 'That code is not correct' }),
    );
    expect(wrong).toMatchObject({ clearCode: true, errors: { code: 'That code is not correct.' }, needsTwoStep: false });
    expect(explainAccessError(new ApiError(403, 'mfa_required', 'Turn on two-factor authentication.'))).toMatchObject({
      needsTwoStep: true,
    });
    expect(explainAccessError(new ApiError(429, 'rate_limited', 'Too many'))).toMatchObject({ clearCode: false, message: 'Too many' });
    expect(explainAccessError(new ApiError(409, 'conflict', 'Already on your team.'))).toMatchObject({
      message: 'Already on your team.',
      clearCode: false,
    });
    expect(explainAccessError(new Error('boom')).message).toMatch(/Something went wrong/);
  });
});

describe('Settings > Team', () => {
  it('lists the people and the invitations; the owner and the person themselves have no actions', async () => {
    team();
    const people = await screen.findByRole('table', { name: 'People with access' });
    expect(await within(people).findByText(/Ada Lovelace/)).toBeInTheDocument();
    expect(within(people).getByText('(you)')).toBeInTheDocument();
    expect(within(people).getAllByText('Owner').length).toBeGreaterThan(0);
    expect(within(people).getByText('Rita Almeida')).toBeInTheDocument();
    expect(within(people).getByText('Analyst')).toBeInTheDocument();
    expect(within(people).getByRole('button', { name: 'Edit access of Rita Almeida' })).toBeEnabled();
    expect(within(people).queryByRole('button', { name: /Ada Lovelace/ })).not.toBeInTheDocument();
    const invites = screen.getByRole('table', { name: 'Invitations' });
    expect(within(invites).getByText('new.dev@example.com')).toBeInTheDocument();
    expect(within(invites).getByText('Pending')).toBeInTheDocument();
    expect(within(invites).getByRole('button', { name: 'Resend the invitation to new.dev@example.com' })).toBeInTheDocument();
  });

  it('asks to turn on two-step verification first, and offers nothing that needs a code', async () => {
    team({ mfa: false });
    expect(await screen.findByText('Turn on two-step verification first')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn on two-step verification' })).toHaveAttribute('href', '/settings?tab=security');
    expect(screen.getByRole('button', { name: 'Invite a person' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Edit access of Rita Almeida' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove Rita Almeida' })).toBeDisabled();
  });

  it('is not offered to a role without team management (and a link to it falls back to Profile)', async () => {
    const m = team({ who: memberSession(['payments:read']) });
    expect(await screen.findByRole('tab', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Team' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Payouts' })).not.toBeInTheDocument();
    expect(m.calls.some((c) => c.url === '/api/team')).toBe(false);
  });

  it('is offered to a member who may manage the team, and hides what they cannot give', async () => {
    const who = memberSession(['team:manage', 'payments:read']);
    team({
      who,
      data: overview({
        members: [
          { ...owner, you: false },
          { ...rita, you: false, permissions: ['payments:read', 'payments:refund'] },
        ],
      }),
    });
    expect(await screen.findByRole('tab', { name: 'Team' })).toBeInTheDocument();
    const people = await screen.findByRole('table', { name: 'People with access' });
    // Rita holds a permission the manager does not: "Higher access", no buttons
    expect(within(people).getByText('Higher access')).toBeInTheDocument();
    expect(within(people).queryByRole('button', { name: /Edit access of Rita/ })).not.toBeInTheDocument();
  });

  describe('inviting', () => {
    it('checks the form before anything is sent', async () => {
      const user = userEvent.setup();
      const m = team();
      await user.click(await screen.findByRole('button', { name: 'Invite a person' }));
      const dlg = await screen.findByRole('dialog', { name: 'Invite a person' });
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      expect(await within(dlg).findByText('Enter the e-mail address of the person to invite')).toBeInTheDocument();
      expect(within(dlg).getByText('Choose at least one permission')).toBeInTheDocument();
      expect(within(dlg).getByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
      expect(m.calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('sends the address, the chosen access and the code, then says it was sent', async () => {
      const user = userEvent.setup();
      let sent: unknown;
      const m = team({
        post: (url, body) => {
          sent = body;
          return url === '/api/team/invites' ? { status: 201, body: { ...invite, email: 'a@b.com', emailSent: true } } : { body: {} };
        },
      });
      await user.click(await screen.findByRole('button', { name: 'Invite a person' }));
      const dlg = await screen.findByRole('dialog', { name: 'Invite a person' });
      await user.type(within(dlg).getByLabelText('E-mail address'), 'A@B.com');
      await user.click(within(dlg).getByRole('button', { name: 'Analyst' }));
      await user.type(within(dlg).getByLabelText('Your authenticator code'), '123456');
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      expect(await within(dlg).findByText('Invitation sent')).toBeInTheDocument();
      expect(sent).toEqual({ email: 'a@b.com', permissions: [...analyst], totpCode: '123456' });
      expect(m.calls.filter((c) => c.method === 'POST' && c.url === '/api/team/invites')).toHaveLength(1);
      expect(within(dlg).queryByText(/token|link:/i)).not.toBeInTheDocument(); // the link is never shown here
    });

    it('full access needs the typed word and sends it', async () => {
      const user = userEvent.setup();
      let sent: Record<string, unknown> = {};
      team({
        post: (_u, body) => {
          sent = body as Record<string, unknown>;
          return { status: 201, body: { ...invite, emailSent: true } };
        },
      });
      await user.click(await screen.findByRole('button', { name: 'Invite a person' }));
      const dlg = await screen.findByRole('dialog', { name: 'Invite a person' });
      await user.type(within(dlg).getByLabelText('E-mail address'), 'boss@example.com');
      await user.click(within(dlg).getByRole('button', { name: 'Full access' }));
      await user.type(within(dlg).getByLabelText('Your authenticator code'), '123456');
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      expect(
        await within(dlg).findByText(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`, { selector: '.field-error span, .field-error' }),
      ).toBeInTheDocument();
      expect(sent).toEqual({});
      await user.type(within(dlg).getByLabelText(`Type ${FULL_ACCESS_CONFIRMATION} to confirm`), FULL_ACCESS_CONFIRMATION);
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      await waitFor(() => expect(sent).toMatchObject({ confirmFullAccess: FULL_ACCESS_CONFIRMATION, totpCode: '123456' }));
      expect((sent.permissions as string[]).length).toBe(TEAM_PERMISSIONS.length);
    });

    it('says so when the invitation exists but the e-mail failed', async () => {
      const user = userEvent.setup();
      team({ post: () => ({ status: 201, body: { ...invite, emailSent: false } }) });
      await user.click(await screen.findByRole('button', { name: 'Invite a person' }));
      const dlg = await screen.findByRole('dialog', { name: 'Invite a person' });
      await user.type(within(dlg).getByLabelText('E-mail address'), 'a@b.com');
      await user.click(within(dlg).getByRole('button', { name: 'Support' }));
      await user.type(within(dlg).getByLabelText('Your authenticator code'), '123456');
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      expect(await within(dlg).findByText('The invitation was created, but the e-mail could not be sent')).toBeInTheDocument();
    });

    it('a wrong code is shown at the code field and the field is emptied', async () => {
      const user = userEvent.setup();
      team({
        post: () => ({
          status: 400,
          body: { error: { code: 'code_invalid', message: 'That code is not correct.', fields: { totpCode: 'That code is not correct' } } },
        }),
      });
      await user.click(await screen.findByRole('button', { name: 'Invite a person' }));
      const dlg = await screen.findByRole('dialog', { name: 'Invite a person' });
      await user.type(within(dlg).getByLabelText('E-mail address'), 'a@b.com');
      await user.click(within(dlg).getByRole('button', { name: 'Analyst' }));
      const code = within(dlg).getByLabelText('Your authenticator code');
      await user.type(code, '123456');
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      expect(await within(dlg).findByText('The invitation was not sent')).toBeInTheDocument();
      expect(code).toHaveValue('');
    });

    it('a conflict and a rate limit are shown as they are', async () => {
      const user = userEvent.setup();
      team({ post: () => ({ status: 409, body: { error: { code: 'conflict', message: 'This person is already on your team.' } } }) });
      await user.click(await screen.findByRole('button', { name: 'Invite a person' }));
      const dlg = await screen.findByRole('dialog', { name: 'Invite a person' });
      await user.type(within(dlg).getByLabelText('E-mail address'), 'rita@example.com');
      await user.click(within(dlg).getByRole('button', { name: 'Analyst' }));
      await user.type(within(dlg).getByLabelText('Your authenticator code'), '123456');
      await user.click(within(dlg).getByRole('button', { name: 'Send invitation' }));
      expect(await within(dlg).findByText('This person is already on your team.')).toBeInTheDocument();
    });
  });

  describe('changing and removing', () => {
    it('edits a member: the current access is pre-ticked and the code is sent with the change', async () => {
      const user = userEvent.setup();
      let sent: unknown;
      let url = '';
      team({
        post: (u, body) => {
          sent = body;
          url = u;
          return { body: { ...rita, label: 'Custom' } };
        },
      });
      await user.click(await screen.findByRole('button', { name: 'Edit access of Rita Almeida' }));
      const dlg = await screen.findByRole('dialog', { name: 'Edit access for Rita Almeida' });
      expect(within(dlg).getByRole('checkbox', { name: /View payments/ })).toBeChecked();
      expect(within(dlg).getByRole('checkbox', { name: /Refund payments/ })).not.toBeChecked();
      await user.click(within(dlg).getByRole('checkbox', { name: /Refund payments/ }));
      await user.type(within(dlg).getByLabelText('Your authenticator code'), '654321');
      await user.click(within(dlg).getByRole('button', { name: 'Save access' }));
      await waitFor(() => expect(sent).toMatchObject({ totpCode: '654321' }));
      expect(url).toBe('/api/team/members/usr_rita000000000000001');
      expect((sent as { permissions: string[] }).permissions).toContain('payments:refund');
    });

    it('removes a member only with a code, and says what removing does not do', async () => {
      const user = userEvent.setup();
      let sent: unknown;
      let url = '';
      team({
        post: (u, body) => {
          sent = body;
          url = u;
          return { body: { ok: true } };
        },
      });
      await user.click(await screen.findByRole('button', { name: 'Remove Rita Almeida' }));
      const dlg = await screen.findByRole('dialog', { name: 'Remove Rita Almeida?' });
      expect(within(dlg).getByText(/lose access immediately/)).toBeInTheDocument();
      expect(within(dlg).getByText('Keys and secrets are not revoked')).toBeInTheDocument();
      await user.click(within(dlg).getByRole('button', { name: 'Remove person' }));
      expect(await within(dlg).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
      expect(sent).toBeUndefined();
      await user.type(within(dlg).getByLabelText('Your authenticator code'), '111222');
      await user.click(within(dlg).getByRole('button', { name: 'Remove person' }));
      await waitFor(() => expect(sent).toEqual({ totpCode: '111222' }));
      expect(url).toBe('/api/team/members/usr_rita000000000000001/remove');
    });

    it('revokes an invitation after a confirmation', async () => {
      const user = userEvent.setup();
      let method = '';
      let url = '';
      const m = team({
        post: (u) => {
          url = u;
          return { body: { ...invite, status: 'revoked' } };
        },
      });
      await user.click(await screen.findByRole('button', { name: 'Revoke the invitation to new.dev@example.com' }));
      const dlg = await screen.findByRole('dialog', { name: 'Revoke this invitation?' });
      await user.click(within(dlg).getByRole('button', { name: 'Revoke invitation' }));
      await waitFor(() => expect(url).toBe('/api/team/invites/inv_invite0000000000001'));
      method = m.calls.find((c) => c.url === url)!.method;
      expect(method).toBe('DELETE');
    });
  });
});
