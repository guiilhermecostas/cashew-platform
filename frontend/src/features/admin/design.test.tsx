import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffRole } from '@cashew/shared';
import { renderApp } from '../../test/helpers';
import { apiError, mockStaffApi, overview, page, staffSession, merchant, payoutAccount, merchantFees } from '../../test/admin';
import { KpiTile } from './components';
import { eventLabel } from './labels';

vi.setConfig({ testTimeout: 60000 });
// The first test of a file pays for loading the lazy console chunk, which is slow on a busy machine.
configure({ asyncUtilTimeout: 25000 });
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => vi.unstubAllGlobals());

const today = new Date().toISOString().slice(0, 10);
const withSeries = {
  ...overview,
  volume30d: [
    { currency: 'USD', payments: 120, amount: 1_234_500, fees: 45_000 },
    { currency: 'EUR', payments: 0, amount: 0, fees: 0 },
  ],
  series30d: [
    { date: today, currency: 'USD', payments: 20, amount: 400_000 },
    { date: '2020-01-01', currency: 'USD', payments: 1, amount: 100 }, // outside the 30 days shown: ignored, never breaks the chart
  ],
};
const audit = [
  { id: 3, ts: new Date().toISOString(), type: 'admin.kyc.approved', accountId: 'acct_1', userId: null, ip: null, meta: null },
  {
    id: 2,
    ts: new Date(Date.now() - 3_600_000).toISOString(),
    type: 'admin.merchant.blocked',
    accountId: 'acct_2',
    userId: null,
    ip: null,
    meta: null,
  },
  {
    id: 1,
    ts: new Date(Date.now() - 86_400_000).toISOString(),
    type: 'some.unknown_event',
    accountId: null,
    userId: null,
    ip: '203.0.113.9',
    meta: null,
  },
];
const routes = (role: StaffRole = 'admin', over: Record<string, unknown> = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role) },
  'GET /api/admin/overview': { body: withSeries },
  'GET /api/admin/audit': page(audit),
  ...over,
});

describe('the console shell is the merchant shell', () => {
  it('opens on "Main menu" like the merchant app, and the sidebar collapses to a rail that is remembered', async () => {
    mockStaffApi(routes());
    renderApp('/admin/overview');
    const nav = await screen.findByRole('navigation', { name: 'Staff console' });
    expect(within(nav).getByRole('group', { name: 'Main menu' })).toBeInTheDocument();

    const shell = document.querySelector('.shell')!;
    expect(shell).not.toHaveAttribute('data-collapsed');
    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(shell).toHaveAttribute('data-collapsed', 'true');
    expect(localStorage.getItem('cw.admin.sidebar')).toBe('1'); // a UI preference only
    // the rail stays usable: every link is still there with its name
    expect(within(nav).getAllByRole('link').length).toBeGreaterThan(5);
    await userEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(shell).not.toHaveAttribute('data-collapsed');
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('offers the light and dark theme in the account menu, light being the default', async () => {
    mockStaffApi(routes());
    renderApp('/admin/overview');
    await screen.findByRole('heading', { name: 'Overview' });
    await userEvent.click(screen.getAllByRole('button', { name: /Account menu for Sam Reviewer/ })[0]!);
    const light = await screen.findByRole('menuitemradio', { name: /Light/ });
    const dark = screen.getByRole('menuitemradio', { name: /Dark/ });
    expect(light).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(dark);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('menuitemradio', { name: /Dark/ })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('menuitemradio', { name: /Light/ }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});

describe('overview', () => {
  it('shows the live volume chart for the currency with the most volume, and the totals table stays under it', async () => {
    mockStaffApi(routes());
    renderApp('/admin/overview');
    const card = await screen.findByRole('region', { name: 'Live volume' });
    const radios = within(card).getByRole('radiogroup', { name: 'Currency' });
    expect(within(radios).getByRole('radio', { name: 'USD' })).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(card.querySelector('.chart')).not.toBeNull()); // jsdom has no layout, so the SVG itself is drawn only in a browser
    expect(within(card).getByText('Live volume')).toBeInTheDocument(); // the legend
    expect(within(card).queryByText(/No live payments in/)).not.toBeInTheDocument();
    const table = within(card).getByRole('table', { name: /Live volume/ });
    expect(within(table).getByText('$12,345.00')).toBeInTheDocument();

    // the quiet currency says so instead of drawing a flat line
    await userEvent.click(within(radios).getByRole('radio', { name: 'EUR' }));
    expect(await within(card).findByText('No live payments in EUR in the last 30 days.')).toBeInTheDocument();
    expect(card.querySelector('.chart')).toBeNull();
  });

  it('shows the latest audit events as plain words, for members who can read the audit log', async () => {
    mockStaffApi(routes('admin'));
    renderApp('/admin/overview');
    const card = await screen.findByRole('region', { name: 'Recent activity' });
    expect(await within(card).findByText('Verification approved')).toBeInTheDocument();
    expect(within(card).getByText('Merchant blocked')).toBeInTheDocument();
    expect(within(card).getByText('Some unknown event')).toBeInTheDocument(); // an unmapped type reads as its last words, never as a raw id
    expect(within(card).queryByText(/acct_|203\.0\.113/)).not.toBeInTheDocument(); // no account, no address
    expect(within(card).getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/admin/audit');
  });

  it('does not even ask for the audit log when the role cannot read it', async () => {
    const m = mockStaffApi(routes('reviewer'));
    renderApp('/admin/overview');
    await screen.findByText('Verifications waiting');
    expect(screen.queryByRole('region', { name: 'Recent activity' })).not.toBeInTheDocument();
    expect(m.calls.some((c) => c.url.startsWith('/api/admin/audit'))).toBe(false);
  });

  it('keeps working when the audit log cannot be loaded', async () => {
    mockStaffApi(routes('admin', { 'GET /api/admin/audit': apiError(500, 'internal_error', 'Boom.') }));
    renderApp('/admin/overview');
    expect(await screen.findByText('The audit log could not be loaded.')).toBeInTheDocument();
    expect(screen.getByText('Verifications waiting')).toBeInTheDocument(); // the rest of the page is untouched
  });
});

describe('KpiTile', () => {
  const tile = (props: Partial<Parameters<typeof KpiTile>[0]> = {}) =>
    render(
      <MemoryRouter>
        <KpiTile label="Verifications waiting" value="3" caption="Identity reviews in the queue" {...props} />
      </MemoryRouter>,
    );

  it('is the merchant dashboard tile: a label, a big number and a caption', () => {
    const { container } = tile();
    const article = screen.getByRole('article', { name: 'Verifications waiting' });
    expect(article).toHaveClass('card', 'home-stat');
    expect(within(article).getByText('3')).toHaveClass('home-stat-value');
    expect(within(article).getByText('Identity reviews in the queue')).toBeInTheDocument();
    expect(container.querySelector('a')).toBeNull(); // no link unless the caller says the role may open it
  });

  it('links to the queue only when given a destination, marks a queue that needs attention and shows a chip', () => {
    tile({ to: '/admin/verifications', emphasis: true, chip: { tone: 'up', text: 'New' } });
    expect(screen.getByRole('link', { name: /Open queue/ })).toHaveAttribute('href', '/admin/verifications');
    expect(screen.getByRole('article')).toHaveClass('adm-tile-hot');
    expect(screen.getByText('New')).toHaveClass('chip-up');
  });

  it('shows skeletons instead of the number while loading, and keeps the link (the destination does not depend on the number)', () => {
    tile({ loading: true, to: '/admin/verifications' });
    expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('link', { name: /Open queue/ })).toBeInTheDocument();
    expect(screen.queryByText('3')).not.toBeInTheDocument();
  });
});

describe('eventLabel', () => {
  it('turns audit event types into words, with a readable fallback', () => {
    expect(eventLabel('admin.kyc.approved')).toBe('Verification approved');
    expect(eventLabel('admin.payout_account.rejected')).toBe('Payout wallet rejected');
    expect(eventLabel('payout.something_new')).toBe('Payout something new');
    expect(eventLabel('weird')).toBe('Weird');
    expect(eventLabel('admin.mfa.failed')).toBe('Wrong authenticator code');
    expect(eventLabel('user.signup')).toBe('Merchant signed up');
  });
});

describe('staff sign-in', () => {
  it('uses the merchant sign-in layout: the form first, then a factual panel about the console', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') });
    const { container } = renderApp('/admin/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(container.querySelector('.auth')).not.toBeNull();
    const main = container.querySelector('main.auth-main')!;
    const side = container.querySelector('aside.auth-side')!;
    expect(main.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // keyboard users meet the form first
    const panel = within(side as HTMLElement);
    for (const claim of ['An authenticator at every sign-in', 'A fresh code for decisions', 'Access by role', 'Everything is recorded'])
      expect(panel.getByText(claim)).toBeInTheDocument();
    expect(panel.getByText('Sessions end after 15 minutes without activity.')).toBeInTheDocument();
    // the illustration is decoration: hidden from assistive technology, and nothing here names a processor or promises a certification
    expect(side.querySelector('.sc-preview')).toHaveAttribute('aria-hidden', 'true');
    expect(side.textContent).not.toMatch(/stripe|gateway|processor|certified|iso 27001|soc 2|pci/i);
  });
});

describe('detail pages: content on the left, a summary on the right', () => {
  it('puts the merchant status, verification and live figures in the summary and the rest in the main column', async () => {
    const detail = {
      ...merchant({ kycStatus: 'approved' }),
      kycSubmittedAt: '2026-04-01T09:00:00.000Z',
      kycReviewedAt: '2026-04-02T09:00:00.000Z',
      kycRejectionReason: null,
      blockedBy: null,
      blockReason: null,
      users: [merchant().owner],
      payoutAccounts: [payoutAccount()],
      live: [{ currency: 'EUR', payments: 4, volume: 50_000, fees: 1_500, balance: 40_000 }],
      recentPayments: [],
      recentActivity: [],
    };
    mockStaffApi({
      'GET /api/admin/auth/session': { body: staffSession('admin') },
      'GET /api/admin/merchants/acct_merchant_0000001': { body: detail },
      'GET /api/admin/merchants/acct_merchant_0000001/fees': { body: merchantFees() },
      'GET /api/admin/fees/preview': {
        body: { amount: 10_000, fee: 320, net: 9_680, percentBps: 290, fixedAmount: 30, source: 'default', ruleId: 'fee_default_usd' },
      },
      'GET /api/admin/merchants/acct_merchant_0000001/payout-terms': { body: {} },
    });
    renderApp('/admin/merchants/acct_merchant_0000001');
    await screen.findByRole('heading', { name: 'Grace Hopper' });
    const aside = screen.getByRole('complementary', { name: 'Summary' });
    expect(within(aside).getByRole('region', { name: 'Verification' })).toBeInTheDocument();
    expect(within(aside).getByRole('region', { name: 'Live figures' })).toBeInTheDocument();
    expect(within(aside).queryByRole('region', { name: 'People' })).not.toBeInTheDocument();
    const main = document.querySelector('.adm-detail-main')!;
    expect(within(main as HTMLElement).getByRole('region', { name: 'People' })).toBeInTheDocument();
    expect(within(main as HTMLElement).getByRole('region', { name: 'Payout wallets' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.adm-detail')).not.toBeNull());
  });
});
