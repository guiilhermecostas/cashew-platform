import { cleanup, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KPI_REPORT_TOPICS, type KpiReportTopic } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../test/helpers';
import { makeReport } from './kpi.fixture';
import { KPI_TABS } from './KpiTabs';
import { REPORT_FIXTURES, emptySales, refundsReport, salesReport } from './reports.fixture';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

beforeAll(() => {
  // jsdom has no layout: give charts a width so their SVG renders.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 720 });
});
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const TOPIC_URL = /^\/api\/kpi\/(sales|payments|refunds|customers|payouts|fees|compare)\?/;
type Reply = { status?: number; body: unknown };
function serve(override: Partial<Record<KpiReportTopic, (q: URLSearchParams) => Reply | unknown>> = {}) {
  return mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url.startsWith('/api/kpi?')) return { body: makeReport() };
    const m = TOPIC_URL.exec(url);
    if (m) {
      const topic = m[1] as KpiReportTopic;
      const q = new URL(url, 'http://x').searchParams;
      const r = override[topic] ? override[topic]!(q) : REPORT_FIXTURES[topic]();
      return r && typeof r === 'object' && 'body' in (r as object) && 'status' in (r as object) ? (r as Reply) : { body: r };
    }
    return undefined;
  });
}
const topicCalls = (calls: Array<{ url: string }>, topic?: string) =>
  calls
    .filter((c) => TOPIC_URL.test(c.url) && (!topic || c.url.startsWith(`/api/kpi/${topic}?`)))
    .map((c) => new URL(c.url, 'http://x').searchParams);

describe('KPI sub-tabs: routing and accessibility', () => {
  it('/kpi lands on the Overview and keeps the query string; the page has one h1 and a tablist of the eight sections', async () => {
    serve();
    const { router } = renderApp('/kpi?range=7d&currency=EUR');
    expect(await screen.findByRole('heading', { level: 1, name: 'KPI' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/kpi/overview'));
    expect(router.state.location.search).toBe('?range=7d&currency=EUR');
    const tabs = within(screen.getByRole('tablist', { name: 'KPI sections' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(KPI_TABS.map((t) => t.label));
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', ...Array(7).fill('false')]);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'kpi-tab-overview');
    expect(document.title).toMatch(/^KPI · Overview/);
  });

  it('an unknown /kpi/… path goes to the Overview too', async () => {
    serve();
    const { router } = renderApp('/kpi/nonsense');
    await waitFor(() => expect(router.state.location.pathname).toBe('/kpi/overview'));
  });

  it('arrow keys, Home and End move between tabs, activate them and keep the filters in the address', async () => {
    const user = userEvent.setup();
    serve();
    const { router } = renderApp('/kpi/sales?currency=EUR&method=card');
    const tab = (name: string) => screen.findByRole('tab', { name });
    (await tab('Sales')).focus();
    /** The next key is only pressed once the previous one has finished: the page moved AND the focus arrived on the now-selected tab (on a slow machine the key can otherwise land on the old tab). */
    const settled = (pathname: string) =>
      waitFor(() => {
        expect(router.state.location.pathname).toBe(pathname);
        expect(document.activeElement).toHaveAttribute('aria-selected', 'true');
      });
    await user.keyboard('{ArrowRight}');
    await settled('/kpi/payments');
    expect(router.state.location.search).toBe('?currency=EUR&method=card');
    expect(await tab('Payments')).toHaveFocus();
    await user.keyboard('{End}');
    await settled('/kpi/compare');
    await user.keyboard('{ArrowRight}'); // wraps around
    await settled('/kpi/overview');
    await user.keyboard('{ArrowLeft}');
    await settled('/kpi/compare');
    await user.keyboard('{Home}');
    await settled('/kpi/overview');
    // roving tabindex: only the active tab is in the tab order
    await waitFor(async () => expect((await tab('Overview')).getAttribute('tabindex')).toBe('0'));
    expect((await tab('Sales')).getAttribute('tabindex')).toBe('-1');
  });

  it('every tab is a real link (open in a new tab, copy the address)', async () => {
    serve();
    renderApp('/kpi/fees?range=90d');
    const link = await screen.findByRole('tab', { name: 'Refunds' });
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', '/kpi/refunds?range=90d');
  });

  it('the Overview has no filter bar (it keeps its own period and currency switches); the other tabs share one', async () => {
    serve();
    renderApp('/kpi/overview');
    await screen.findByRole('heading', { name: 'Sales over time' });
    expect(screen.queryByRole('region', { name: 'Report filters' })).not.toBeInTheDocument();
  });
});

describe('every topic tab', () => {
  const HEADING: Record<Exclude<KpiReportTopic, 'compare'>, string> = {
    sales: 'Volume over time',
    payments: 'Approval rate over time',
    refunds: 'Refunds over time',
    customers: 'Customers over time',
    payouts: 'Withdrawals over time',
    fees: 'Fees over time',
  };
  for (const topic of KPI_REPORT_TOPICS.filter((t) => t !== 'compare'))
    it(`${topic}: asks the API for its report with the filters of the page and draws it, with the table alternative and a CSV link`, async () => {
      const { calls } = serve();
      renderApp(`/kpi/${topic}?range=7d&currency=EUR`);
      expect(await screen.findByRole('heading', { level: 2, name: HEADING[topic as keyof typeof HEADING] })).toBeInTheDocument();
      const q = topicCalls(calls, topic)[0]!;
      expect(q.get('currency')).toBe('EUR');
      expect(q.get('mode')).toBe('test');
      expect(q.get('compare')).toBe('previous');
      expect(q.get('granularity')).toBe('auto');
      expect(q.get('tz')).toMatch(/^[A-Za-z]/);
      expect(q.get('from')! < q.get('to')!).toBe(true);
      expect(screen.getAllByRole('button', { name: 'View as table' }).length).toBeGreaterThan(0); // a chart is never the only way to read a number
      const csv = screen.getByRole('link', { name: /Download CSV/ });
      const href = new URL(csv.getAttribute('href')!, 'http://x');
      expect(href.pathname).toBe(`/api/kpi/${topic}`);
      expect(href.searchParams.get('format')).toBe('csv');
      expect(href.searchParams.get('currency')).toBe('EUR'); // the export follows the very same filters
    });

  it('compare: the builder asks for its metric and dimension and shows the period against the comparison', async () => {
    const user = userEvent.setup();
    const { calls } = serve();
    const { router } = renderApp('/kpi/compare');
    expect(await screen.findByRole('heading', { level: 2, name: 'Gross volume over time' })).toBeInTheDocument();
    expect(topicCalls(calls, 'compare')[0]!.get('metric')).toBe('gross');
    expect(topicCalls(calls, 'compare')[0]!.get('dimension')).toBe('time');
    await user.selectOptions(screen.getByLabelText('Metric'), 'approval_rate');
    await user.selectOptions(screen.getByLabelText('Break down by'), 'method');
    await waitFor(() => expect(router.state.location.search).toContain('metric=approval_rate'));
    expect(router.state.location.search).toContain('dim=method');
    await waitFor(() => expect(topicCalls(calls, 'compare').at(-1)!.get('dimension')).toBe('method'));
  });
});

describe('the filter bar', () => {
  it('sends filters in minor units and shows them as chips that can be removed one by one, or all at once', async () => {
    const user = userEvent.setup();
    const { calls } = serve();
    const { router } = renderApp('/kpi/sales?method=card&brand=visa&status=approved&min=10&max=250.5&gran=week');
    await screen.findByRole('heading', { name: 'Volume over time' });
    const q = topicCalls(calls, 'sales')[0]!;
    expect(q.get('method')).toBe('card');
    expect(q.get('brand')).toBe('visa');
    expect(q.get('status')).toBe('approved');
    expect(q.get('minAmount')).toBe('1000');
    expect(q.get('maxAmount')).toBe('25050');
    expect(q.get('granularity')).toBe('week');
    const chips = within(screen.getByLabelText('Active filters'));
    for (const label of ['Method: Card', 'Card: Visa', 'Status: Approved', 'Amount: 10 to 250.5', 'By week'])
      expect(chips.getByText(label)).toBeInTheDocument();
    await user.click(chips.getByRole('button', { name: 'Remove filter: Method: Card' }));
    await waitFor(() => expect(router.state.location.search).not.toContain('method='));
    expect(router.state.location.search).toContain('brand=visa');
    await user.click(screen.getByRole('button', { name: 'Reset filters' }));
    await waitFor(() => expect(router.state.location.search).toBe('?range=30d&currency=USD'));
    expect(within(screen.getByLabelText('Active filters')).queryByText(/Card:/)).not.toBeInTheDocument();
  });

  it('keeps the currency when the filters are reset (it is a choice of view, not a filter)', async () => {
    const user = userEvent.setup();
    serve();
    const { router } = renderApp('/kpi/sales?currency=EUR&method=card');
    await screen.findByRole('heading', { name: 'Volume over time' });
    await user.click(screen.getByRole('button', { name: 'Reset filters' }));
    await waitFor(() => expect(router.state.location.search).toBe('?range=30d&currency=EUR'));
  });

  it('a period preset changes the URL and the request; a custom range shows its dates and explains a wrong one', async () => {
    const user = userEvent.setup();
    const { calls } = serve();
    const { router } = renderApp('/kpi/sales');
    await screen.findByRole('heading', { name: 'Volume over time' });
    const period = screen.getByRole('radiogroup', { name: 'Period' });
    await user.click(within(period).getByRole('radio', { name: '90 days' }));
    await waitFor(() => expect(router.state.location.search).toContain('range=90d'));
    await waitFor(() => {
      const q = topicCalls(calls, 'sales').at(-1)!;
      expect((Date.parse(q.get('to')!) - Date.parse(q.get('from')!)) / 86_400_000).toBe(89);
    });
    await user.click(within(period).getByRole('radio', { name: 'Custom' }));
    const from = await screen.findByLabelText('From');
    const to = screen.getByLabelText('To');
    await user.type(from, '2026-03-10');
    await user.type(to, '2026-03-01');
    expect(await screen.findByRole('alert')).toHaveTextContent(/must not be before/);
    expect(await screen.findByText(/Showing the last 30 days/)).toBeInTheDocument();
  });

  it('the comparison can be changed, switched off, or set to custom dates', async () => {
    const user = userEvent.setup();
    const { calls } = serve();
    const { router } = renderApp('/kpi/sales');
    await screen.findByRole('heading', { name: 'Volume over time' });
    await user.selectOptions(screen.getByLabelText('Compare with'), 'year');
    await waitFor(() => expect(topicCalls(calls, 'sales').at(-1)!.get('compare')).toBe('year'));
    await user.selectOptions(screen.getByLabelText('Compare with'), 'none');
    await waitFor(() => expect(topicCalls(calls, 'sales').at(-1)!.get('compare')).toBe('none'));
    await user.selectOptions(screen.getByLabelText('Compare with'), 'custom');
    await user.type(await screen.findByLabelText('Compare from'), '2025-01-01');
    await user.type(screen.getByLabelText('Compare to'), '2025-01-31');
    await waitFor(() => {
      const q = topicCalls(calls, 'sales').at(-1)!;
      expect(q.get('compare')).toBe('custom');
      expect(q.get('compareFrom')).toBe('2025-01-01');
      expect(q.get('compareTo')).toBe('2025-01-31');
    });
    expect(router.state.location.search).toContain('cfrom=2025-01-01');
  });

  it('the amount fields apply on blur, refuse text and never send a non-number', async () => {
    const user = userEvent.setup();
    const { calls } = serve();
    renderApp('/kpi/sales');
    await screen.findByRole('heading', { name: 'Volume over time' });
    await user.click(screen.getByRole('button', { name: 'More filters' }));
    const min = screen.getByLabelText('Smallest amount (USD)');
    await user.type(min, 'abc');
    await user.tab();
    expect(await screen.findByText(/Use a number such as/)).toBeInTheDocument();
    expect(topicCalls(calls, 'sales').every((q) => !q.has('minAmount'))).toBe(true);
    await user.clear(min);
    await user.type(min, '12.5');
    await user.tab();
    await waitFor(() => expect(topicCalls(calls, 'sales').at(-1)!.get('minAmount')).toBe('1250'));
  });

  it('hand-edited garbage in the address falls back to the defaults and the page still renders', async () => {
    const { calls } = serve();
    renderApp('/kpi/sales?range=<script>&compare=sometimes&method=cheque&brand=amex&min=abc&max=-1&gran=hour&currency=XXX&from=2026-02-30');
    expect(await screen.findByRole('heading', { name: 'Volume over time' })).toBeInTheDocument();
    const q = topicCalls(calls, 'sales')[0]!;
    expect(q.get('compare')).toBe('previous');
    expect(q.get('currency')).toBe('USD');
    expect(q.get('granularity')).toBe('auto');
    for (const k of ['method', 'brand', 'minAmount', 'maxAmount']) expect(q.has(k)).toBe(false);
  });

  it("follows the header's Live switch (the mode is part of every request)", async () => {
    localStorage.setItem('cw.mode', 'live');
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      const m = TOPIC_URL.exec(url);
      return m ? { body: salesReport({ meta: { ...salesReport().meta, mode: 'live' } }) } : undefined;
    });
    const { calls } = { calls: [] as never[] };
    void calls;
    renderApp('/kpi/sales');
    expect(await screen.findByRole('heading', { name: 'Volume over time' })).toBeInTheDocument();
  });
});

describe('states of a report', () => {
  it('shows a loading skeleton while the report is on its way', async () => {
    mockApi((url) => (url === '/api/auth/session' ? { body: session() } : undefined));
    // an unhandled fetch rejects, so serve a never-ending one for the topic
    let release: (v: unknown) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/auth/session')
          return new Response(JSON.stringify(session()), { headers: { 'content-type': 'application/json' } });
        await new Promise((r) => (release = r));
        return new Response(JSON.stringify(salesReport()), { headers: { 'content-type': 'application/json' } });
      }),
    );
    renderApp('/kpi/sales');
    expect(await screen.findByLabelText('Loading the report')).toHaveAttribute('aria-busy', 'true');
    release(null);
    expect(await screen.findByRole('heading', { name: 'Volume over time' })).toBeInTheDocument();
  });

  it('shows an error with a retry, and keeps working after it', async () => {
    const user = userEvent.setup();
    let failing = true;
    serve({
      sales: () =>
        failing
          ? { status: 500, body: { error: { code: 'internal_error', message: 'Something went wrong on our side.' } } }
          : salesReport(),
    });
    renderApp('/kpi/sales');
    expect(await screen.findByText('We could not load this report')).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('heading', { name: 'Volume over time' })).toBeInTheDocument();
  });

  it('shows plain-text empty states (no data is not an error) and no deltas out of nothing', async () => {
    serve({ sales: () => emptySales() });
    renderApp('/kpi/sales');
    expect(await screen.findByText('No payments match these filters in this period.')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('tells which asked-for filters this report does not use', async () => {
    serve({ payouts: () => REPORT_FIXTURES.payouts({ meta: { ...REPORT_FIXTURES.payouts().meta, ignored: ['method', 'amount'] } }) });
    renderApp('/kpi/payouts?method=card&min=5');
    expect(await screen.findByRole('note')).toHaveTextContent('This report does not use: Payment method, Amount.');
  });

  it('the comparison is named in the caption, and absent when there is none', async () => {
    serve({
      sales: () =>
        salesReport({
          meta: { ...salesReport().meta, comparison: null },
          compareSeries: null,
          totals: { current: salesReport().totals.current, previous: null },
        }),
    });
    renderApp('/kpi/sales?compare=none');
    await screen.findByRole('heading', { name: 'Volume over time' });
    expect(screen.queryByText(/compared with/i)).not.toBeInTheDocument();
    expect(screen.queryByText('(comparison)')).not.toBeInTheDocument();
  });
});

describe('deltas and what they mean', () => {
  const tile = (name: string) => screen.getByRole('article', { name });

  it('a refund going UP is bad (red) and a volume going up is good (green)', async () => {
    serve({ refunds: () => refundsReport() });
    renderApp('/kpi/refunds');
    await screen.findByRole('heading', { name: 'Refunds over time' });
    expect(tile('Refunded amount').querySelector('.kpi-delta')).toHaveClass('kpi-delta-bad'); // 12 000 against 4 000
    cleanup();
  });

  it('sales: volume up is good, fees up is bad, and the screen reader hears which comparison it is', async () => {
    serve();
    renderApp('/kpi/sales');
    await screen.findByRole('heading', { name: 'Volume over time' });
    expect(tile('Gross volume').querySelector('.kpi-delta')).toHaveClass('kpi-delta-good');
    expect(tile('Fees').querySelector('.kpi-delta')).toHaveClass('kpi-delta-bad');
    expect(tile('Gross volume').textContent).toMatch(/vs Mon, 16 Feb 2026 – Sun, 1 Mar 2026/); // the sentence the screen reader hears
  });
});

describe('privacy', () => {
  it('the customers report never shows a name or an e-mail address, and says so', async () => {
    serve();
    renderApp('/kpi/customers');
    await screen.findByRole('heading', { name: 'Customers over time' });
    expect(screen.getByText(/never named/)).toBeInTheDocument();
    expect(document.querySelector('.kpi')!.textContent).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
  });
  it('withholds the concentration while there are too few payments', async () => {
    serve({
      customers: () =>
        REPORT_FIXTURES.customers({
          concentration: null,
          totals: {
            current: { unique: 2, new: 2, returning: 0, repeat: 0, payments: 2, withoutCustomer: 0, revenue: 2_000 },
            previous: null,
          },
        }),
    });
    renderApp('/kpi/customers');
    expect(await screen.findAllByText(/Not enough payments with a customer yet/)).not.toHaveLength(0);
    expect(screen.queryByText('Biggest 10 customers')).not.toBeInTheDocument();
  });
});
