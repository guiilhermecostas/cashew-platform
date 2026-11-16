import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SUPPORT_EMAIL } from '@cashew/shared';
import { mockApi, renderApp, session } from '../test/helpers';

configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const api = (blocked: boolean) =>
  mockApi((url) => {
    if (url.startsWith('/api/auth/session')) return { body: session({}, { blocked, kycStatus: 'approved', liveEnabled: true }) };
    if (url.startsWith('/api/overview')) return { body: { totals: [], series: [] } };
    return url.startsWith('/api/') ? { body: { data: [], nextCursor: null } } : undefined;
  });

describe('the blocked-account notice', () => {
  it('is shown on every page of the dashboard while the account is blocked, with the support address as a mailto link', async () => {
    api(true);
    renderApp('/settings');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Your account is blocked')).toBeInTheDocument();
    expect(alert).toHaveTextContent(/cannot create payments or request payouts/i);
    expect(alert).toHaveTextContent(/payments API is disabled/i);
    const link = within(alert).getByRole('link', { name: SUPPORT_EMAIL });
    expect(link).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    expect(SUPPORT_EMAIL).toBe('support@cajusub.com.br');
    // it cannot be dismissed
    expect(within(alert).queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('follows the merchant to another page', async () => {
    const user = userEvent.setup();
    api(true);
    renderApp('/payments');
    expect(await screen.findByText('Your account is blocked')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Balances' }));
    expect(await screen.findByText('Your account is blocked')).toBeInTheDocument();
  });

  it('is not shown when the account is active', async () => {
    api(false);
    renderApp('/settings');
    await screen.findByRole('link', { name: 'Payments' }); // the shell is up
    expect(screen.queryByText('Your account is blocked')).not.toBeInTheDocument();
  });

  it('disables "Create payment link" inside the dialog and says why', async () => {
    const user = userEvent.setup();
    api(true);
    renderApp('/payments');
    await screen.findByText('Your account is blocked');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!); // it appears once the (empty) list has loaded
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    expect(within(dialog).getByText('Your account is blocked')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Create payment link' })).toBeDisabled();
  });
});
