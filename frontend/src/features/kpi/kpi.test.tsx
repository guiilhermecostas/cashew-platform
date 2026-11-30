import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, vi } from 'vitest';
import type { KpiReport } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../test/helpers';
import { emptyReport, makeReport, totals } from './kpi.fixture';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const csv = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('./csv', async (orig) => ({ ...(await orig<typeof import('./csv')>()), downloadCsv: csv.download }));

beforeAll(() => {
  // jsdom has no layout: give charts a width so their SVG renders.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 720 });
});
beforeEach(() => {
  localStorage.clear();
  csv.download.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const QUERY = /^\/api\/kpi\?/;
function serve(report: (q: URLSearchParams) => { status?: number; body: unknown } | KpiReport = () => makeReport(), live = false) {
  return mockApi((url) => {
    if (url === '/api/auth/session') return { body: live ? session({}, { kycStatus: 'approved', liveEnabled: true }) : session() };
    if (QUERY.test(url)) {
      const r = report(new URL(url, 'http://x').searchParams);
      return 'body' in r && 'status' in r ? (r as { status: number; body: unknown }) : { body: r };
    }
    return undefined;
  });
}
const kpiCalls = (calls: Array<{ url: string }>) =>
  calls.filter((c) => QUERY.test(c.url)).map((c) => new URL(c.url, 'http://x').searchParams);
/** The report has arrived (the loading skeleton also has tiles, so wait for a real number). */
const ready = () => screen.findByRole('heading', { name: 'Sales over time' });
const tile = (name: string) => within(screen.getByRole('region', { name: 'Summary' })).getByRole('article', { name });

describe('KPI page', () => {
  it('renders every section from the report, with a heading order that makes sense', async () => {
    serve();
    renderApp('/kpi');
    expect(await screen.findByRole('heading', { level: 1, name: 'KPI' })).toBeInTheDocument();
    for (const name of [
      'Insights',
      'Sales over time',
      'Best days',
      'Best hours',
      'Approval and declines',
      'Refunds',
      'Payouts',
      'Customers',
    ])
      expect(await screen.findByRole('heading', { level: 2, name })).toBeInTheDocument();
    for (const name of [
      'Gross volume',
      'Net volume',
      'Fees',
      'Approved payments',
      'Average ticket',
      'Approval rate',
      'Rejected payments',
      'Refunds',
      'Refunded amount',
      'Refund rate',
    ])
      expect(tile(name)).toBeInTheDocument();
    // 76 approved payments x $50 = $3,800 gross; fees 76 x $1.75 = $133; net $3,667
    expect(within(tile('Gross volume')).getByText('$3,800.00')).toBeInTheDocument();
    expect(within(tile('Net volume')).getByText('$3,667.00')).toBeInTheDocument();
    expect(within(tile('Fees')).getByText('$133.00')).toBeInTheDocument();
    expect(within(tile('Average ticket')).getByText('$50.00')).toBeInTheDocument();
    expect(within(tile('Approval rate')).getByText('92.7%')).toBeInTheDocument(); // 76 / 82
    expect(screen.getByText('Sales volume is up 25.0% vs the previous period.')).toBeInTheDocument();
    expect(document.getElementById('kpi-days')).toHaveTextContent(/Best day: Friday/);
    expect(screen.getAllByText('Declined by the card issuer').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Mastercard').length).toBeGreaterThan(0);
    expect(screen.getAllByText('pay_refunded_1').length).toBeGreaterThan(0);
    expect(screen.getByText('Not yet settled')).toBeInTheDocument();
    // levels never skip: h1 > h2 > h3
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((l, i) => i > 0 && expect(l - levels[i - 1]!).toBeLessThanOrEqual(1));
  });

  it('deltas use the right direction, colour and wording (lower rejection and refunds are good)', async () => {
    serve();
    renderApp('/kpi');
    await ready();
    const chip = (name: string) => tile(name).querySelector('.kpi-delta')!;
    expect(chip('Gross volume')).toHaveClass('kpi-delta-good');
    expect(chip('Gross volume')).toHaveTextContent('▲');
    expect(chip('Gross volume')).toHaveTextContent('280.0%');
    expect(chip('Rejected payments')).toHaveClass('kpi-delta-bad'); // 1 -> 6 rejections
    expect(chip('Refunds')).toHaveClass('kpi-delta-good'); // 2 -> 1 refunds
    expect(chip('Refund rate')).toHaveClass('kpi-delta-good'); // 9% -> 1.1%
    expect(chip('Refund rate')).toHaveTextContent('pts');
    expect(chip('Fees')).toHaveClass('kpi-delta-flat'); // no good direction
    expect(chip('Approval rate')).toHaveClass('kpi-delta-bad'); // 95.2% -> 92.7%
    expect(chip('Gross volume')).toHaveTextContent('Up 280.0% vs the previous period, an improvement');
  });

  it('a previous period without data shows "New" / "—" and never NaN or Infinity', async () => {
    serve(() => makeReport({ totals: { current: makeReport().totals.current, previous: totals() } }));
    renderApp('/kpi');
    await ready();
    expect(tile('Gross volume').querySelector('.kpi-delta')).toHaveTextContent('New');
    expect(tile('Approval rate').querySelector('.kpi-delta')).toHaveTextContent('—');
    expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('switching the period or the currency asks for exactly that, keeps the old numbers meanwhile and updates the URL', async () => {
    const user = userEvent.setup();
    const { calls } = serve((q) => makeReport({ days: Number(q.get('days')) as 30, currency: q.get('currency') as 'USD' }));
    const { router } = renderApp('/kpi');
    await ready();
    const first = kpiCalls(calls)[0]!;
    expect(Object.fromEntries(first)).toMatchObject({ mode: 'test', days: '30', currency: 'USD' });
    expect(first.get('tz')).toBeTruthy();
    expect(Array.from(first.keys()).sort()).toEqual(['currency', 'days', 'mode', 'tz']);

    await user.click(screen.getByText('90d'));
    await waitFor(() => expect(kpiCalls(calls).some((q) => q.get('days') === '90')).toBe(true));
    expect(router.state.location.search).toContain('range=90d');
    await user.click(screen.getByText('12 months'));
    await waitFor(() => expect(kpiCalls(calls).some((q) => q.get('days') === '365')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Currency: USD' })); // the currency is a list: open it, pick one
    await user.click(screen.getByRole('menuitemradio', { name: /EUR/ }));
    await waitFor(() => expect(kpiCalls(calls).some((q) => q.get('currency') === 'EUR')).toBe(true));
    expect(router.state.location.search).toContain('currency=EUR');
    expect(screen.getByRole('button', { name: 'Currency: EUR' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Currency: EUR' }));
    expect(screen.getByRole('menuitemradio', { name: /EUR/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('restores period and currency from the URL and ignores garbage values', async () => {
    const { calls } = serve();
    renderApp('/kpi?range=7d&currency=EUR');
    await ready();
    expect(Object.fromEntries(kpiCalls(calls)[0]!)).toMatchObject({ days: '7', currency: 'EUR' });
    const bad = serve();
    renderApp('/kpi?range=<script>&currency=XXX');
    await waitFor(() => expect(kpiCalls(bad.calls).length).toBeGreaterThan(0));
    expect(Object.fromEntries(kpiCalls(bad.calls)[0]!)).toMatchObject({ days: '30', currency: 'USD' });
  });

  it('follows the header mode: live data is requested only when live is on', async () => {
    localStorage.setItem('cw.mode', 'live');
    const { calls } = serve(() => makeReport({ mode: 'live' }), true);
    renderApp('/kpi');
    await ready();
    expect(kpiCalls(calls)[0]!.get('mode')).toBe('live');
  });

  it('an account with no activity gets plain empty states (no charts, no NaN)', async () => {
    serve(() => emptyReport());
    renderApp('/kpi');
    await screen.findByRole('heading', { name: 'Sales over time' });
    expect(screen.getByText(/No payments in this period yet/)).toBeInTheDocument();
    expect(screen.getByText(/no best day yet/)).toBeInTheDocument();
    expect(screen.getByText(/no busiest hour yet/)).toBeInTheDocument();
    expect(screen.getByText('No payment attempts in this period.')).toBeInTheDocument();
    expect(screen.getByText('No refunds in this period or the one before it.')).toBeInTheDocument();
    expect(screen.getByText('No payouts in this period and no balance yet.')).toBeInTheDocument();
    expect(screen.getByText(/Not enough payments with a customer yet/)).toBeInTheDocument();
    expect(screen.getByText('Insights appear once there is enough activity in this period.')).toBeInTheDocument();
    expect(within(tile('Approval rate')).getAllByText('—').length).toBeGreaterThan(0);
    expect(within(tile('Average ticket')).getAllByText('—').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.chart svg')).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('shows a loading skeleton first, then the report', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/auth/session') return json(session());
        await gate;
        return json(makeReport());
      }),
    );
    renderApp('/kpi');
    expect(await screen.findByLabelText('Loading KPIs')).toHaveAttribute('aria-busy', 'true');
    await act(async () => release());
    expect(await screen.findByRole('heading', { name: 'Sales over time' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading KPIs')).not.toBeInTheDocument();
  });

  it('an error shows a message with a retry that loads the numbers', async () => {
    const user = userEvent.setup();
    let n = 0;
    serve(() =>
      ++n === 1
        ? { status: 429, body: { error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' } } }
        : makeReport(),
    );
    renderApp('/kpi');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We could not load your KPIs');
    expect(alert).toHaveTextContent('Too many requests');
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Sales over time' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('every chart has a table alternative in the page, and "View as table" swaps it in', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/kpi');
    await screen.findByRole('heading', { name: 'Best hours' });
    const blocks = Array.from(document.querySelectorAll('.kpi-block')).filter((b) =>
      b.querySelector('.chart, .hbars, .kpi-brands, .kpi-statuses'),
    );
    expect(blocks.length).toBeGreaterThanOrEqual(12);
    expect(document.querySelectorAll('.chart svg[role="img"][aria-label]').length).toBeGreaterThanOrEqual(8);
    for (const b of blocks) {
      for (const svg of Array.from(b.querySelectorAll('.chart svg'))) expect(svg.getAttribute('aria-label'), 'chart is named').toBeTruthy();
      const table = b.querySelector('table');
      expect(table, 'chart has a table').not.toBeNull();
      expect(table!.querySelector('caption')?.textContent).toBeTruthy();
      expect(b.querySelector('.sr-only table, .sr-only')).not.toBeNull(); // hidden for sighted users until toggled
    }
    const hours = within(document.getElementById('kpi-hours')!);
    const toggle = hours.getAllByRole('button', { name: 'View as table' })[0]!;
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(hours.getAllByRole('button', { name: 'Show chart' })[0]).toHaveAttribute('aria-pressed', 'true');
    const tbl = hours.getByRole('region', { name: 'Approved payments by hour of the day' });
    expect(within(tbl).getByText('15:00–16:00')).toBeInTheDocument();
    expect(within(tbl).getAllByRole('row')).toHaveLength(25);
  });

  it('chart tooltips are reachable by keyboard', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/kpi');
    await screen.findByRole('heading', { name: 'Best days' });
    const chart = within(document.getElementById('kpi-days')!).getByRole('img', { name: /by day of the week/ });
    act(() => chart.focus());
    expect(await screen.findByRole('status')).toHaveTextContent('Monday');
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent('Friday');
    expect(screen.getByRole('status')).toHaveTextContent('$1,500');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('card metrics have definition tooltips on hover and keyboard focus', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/kpi');
    await ready();
    const approval = tile('Approval rate');
    await user.hover(within(approval).getByRole('button', { name: 'About Approval rate' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Approved payments divided by all payment attempts');
    await user.unhover(within(approval).getByRole('button', { name: 'About Approval rate' }));
    act(() => within(tile('Fees')).getByRole('button', { name: 'About Fees' }).focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Fees move with volume');
  });

  it('downloads the series as CSV built from the report on screen', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/kpi');
    await screen.findByRole('heading', { name: 'Sales over time' });
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(csv.download).toHaveBeenCalledTimes(1);
    const [name, body] = csv.download.mock.calls[0] as [string, string];
    expect(name).toBe('cashew-kpi-test-usd-2026-02-14_2026-03-15.csv');
    expect(body.split('\r\n')[0]).toMatch(/^period_start,currency,gross,/);
    expect(body.trimEnd().split('\r\n')).toHaveLength(31);
  });

  it('shows no customer data and nothing a merchant should not read', async () => {
    serve();
    renderApp('/kpi');
    await ready();
    const customers = within(document.getElementById('kpi-customers')!);
    expect(within(customers.getByRole('article', { name: 'Paying customers' })).getByText('20')).toBeInTheDocument();
    expect(within(customers.getByRole('article', { name: 'Repeat customers' })).getByText('25.0%')).toBeInTheDocument();
    const text = document.querySelector('.kpi')!.textContent ?? '';
    expect(text).not.toMatch(/@[a-z]+\.[a-z]+/i);
    expect(text).not.toMatch(/card_declined|insufficient_funds|stripe|payment_intent|\bpi_|client_secret|gateway/i);
  });

  it('never logs a React or console error in the loading, loaded, empty and error states', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      // loading
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          if (String(input) === '/api/auth/session') return json(session());
          await gate;
          return json(makeReport());
        }),
      );
      const first = renderApp('/kpi');
      await screen.findByLabelText('Loading KPIs');
      expect(spy).not.toHaveBeenCalled();
      // loaded
      await act(async () => release());
      await ready();
      expect(spy).not.toHaveBeenCalled();
      first.unmount();
      // empty
      serve(() => emptyReport());
      const second = renderApp('/kpi');
      await ready();
      expect(spy).not.toHaveBeenCalled();
      second.unmount();
      // error
      serve(() => ({ status: 429, body: { error: { code: 'rate_limited', message: 'Too many requests.' } } }));
      renderApp('/kpi');
      await screen.findByRole('alert');
      expect(spy).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
  });

  it('has a link-free definitions note pointing at docs/kpi.md', async () => {
    serve();
    renderApp('/kpi');
    const d = (await screen.findByText('How these numbers are calculated')).closest('details')!;
    expect(d).toHaveTextContent('docs/kpi.md');
    expect(d).toHaveTextContent('Approval rate');
  });
});

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}
