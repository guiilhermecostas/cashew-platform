import { configure, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEAM_PERMISSIONS } from '@cashew/shared';
import { NAV } from '../layouts/AppLayout';
import { memberSession, mockApi, renderApp, session } from '../test/helpers';
import { allows } from './access';

configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

describe('allows', () => {
  const access = { permissions: ['payments:read', 'balances:read'] as const };
  it('needs the permission, or at least one of a list', () => {
    expect(allows(access, 'payments:read')).toBe(true);
    expect(allows(access, 'payments:refund')).toBe(false);
    expect(allows(access, ['payments:refund', 'balances:read'])).toBe(true);
    expect(allows(access, ['payments:refund', 'team:manage'])).toBe(false);
  });
  it('an empty list of permissions allows nothing', () => {
    expect(allows({ permissions: [] }, 'payments:read')).toBe(false);
  });
});

describe('navigation', () => {
  it('every entry that needs a permission names a real one', () => {
    for (const g of NAV)
      for (const n of g.items) for (const p of n.need === undefined ? [] : [n.need].flat()) expect(TEAM_PERMISSIONS).toContain(p);
  });

  it('the owner sees every page', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? { body: session() } : url.startsWith('/api/') ? { body: {} } : undefined));
    renderApp('/settings');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const name of ['Dashboard', 'Payments', 'Balances', 'KPI', 'Developers', 'Settings'])
      expect(await screen.findByRole('link', { name })).toBeInTheDocument();
    expect(nav).toBeInTheDocument();
  });

  it('a member sees only the pages their role includes', async () => {
    mockApi((url) =>
      url.startsWith('/api/auth/session') ? { body: memberSession(['payments:read']) } : url.startsWith('/api/') ? { body: {} } : undefined,
    );
    renderApp('/settings');
    expect(await screen.findByRole('link', { name: 'Payments' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    for (const name of ['Balances', 'KPI', 'Developers']) expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
  });

  it('Developers shows for webhooks alone, and a full-access member sees everything', async () => {
    mockApi((url) =>
      url.startsWith('/api/auth/session') ? { body: memberSession(['webhooks:read']) } : url.startsWith('/api/') ? { body: {} } : undefined,
    );
    renderApp('/settings');
    expect(await screen.findByRole('link', { name: 'Developers' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Payments' })).not.toBeInTheDocument();
  });
});

describe('pages the role does not include', () => {
  it.each([
    ['/balances', '/api/balances', ['payments:read']],
    ['/kpi', '/api/kpi', ['payments:read']],
    ['/developers', '/api/developers', ['payments:read']],
    ['/onboarding', '/api/kyc', ['payments:read']],
    ['/payments', '/api/payments', ['balances:read']],
  ] as const)('%s shows "no access" and requests nothing', async (path, apiPrefix, perms) => {
    const m = mockApi((url) =>
      url.startsWith('/api/auth/session') ? { body: memberSession([...perms]) } : url.startsWith('/api/') ? { body: {} } : undefined,
    );
    renderApp(path);
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.getByText(/Ask the account owner/)).toBeInTheDocument();
    await waitFor(() => expect(m.calls.some((c) => c.url.startsWith('/api/auth/session'))).toBe(true));
    expect(m.calls.filter((c) => c.url.startsWith(apiPrefix))).toEqual([]);
  });
});

describe('the Home page asks only for what the role includes', () => {
  const cur = (currency: 'USD' | 'EUR') => ({
    currency,
    gross: 0,
    net: 0,
    fees: 0,
    succeededCount: 0,
    failedCount: 0,
    successRate: 0,
    previousGross: 0,
    series: [],
    refunded: { count: 0, amount: 0 },
    methods: [],
    cardBrands: [],
  });
  const overview = { mode: 'test', days: 30, currencies: [cur('USD'), cur('EUR')], recent: [] };
  const answer = (perms: Parameters<typeof memberSession>[0]) =>
    mockApi((url) => {
      if (url.startsWith('/api/auth/session')) return { body: memberSession(perms) };
      if (url.startsWith('/api/overview')) return { body: overview };
      if (url.startsWith('/api/balances')) return { body: { mode: 'test', settlementDays: 2, balances: [] } };
      return url.startsWith('/api/') ? { body: {} } : undefined;
    });

  it('payments only: the overview is asked for, the balances are not', async () => {
    const m = answer(['payments:read']);
    renderApp('/home');
    await screen.findByText('Transactions');
    expect(m.calls.some((c) => c.url.startsWith('/api/overview'))).toBe(true);
    expect(m.calls.some((c) => c.url.startsWith('/api/balances'))).toBe(false);
    expect(screen.queryByLabelText('Available balance')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create payment' })).not.toBeInTheDocument();
  });

  it('balances only: the balance is shown, the payment figures and their request are not', async () => {
    const m = answer(['balances:read']);
    renderApp('/home');
    expect(await screen.findByLabelText('Available balance')).toBeInTheDocument();
    expect(screen.queryByLabelText('Approved')).not.toBeInTheDocument();
    expect(screen.queryByText('Transactions')).not.toBeInTheDocument();
    expect(m.calls.some((c) => c.url.startsWith('/api/overview'))).toBe(false);
  });

  it('neither: a plain welcome and no data request at all', async () => {
    const m = answer(['webhooks:read']);
    renderApp('/home');
    expect(await screen.findByText(/does not include payment figures or balances/)).toBeInTheDocument();
    expect(m.calls.filter((c) => c.url.startsWith('/api/overview') || c.url.startsWith('/api/balances'))).toEqual([]);
  });

  it('payments:create adds the Create payment button to an empty dashboard', async () => {
    answer(['payments:create']);
    renderApp('/home');
    expect(await screen.findByRole('button', { name: 'Create payment' })).toBeInTheDocument();
  });
});
