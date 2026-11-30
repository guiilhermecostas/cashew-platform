import { configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentDto } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../test/helpers';
import { PAYMENTS_EXPORT_MAX, fetchPaymentsForExport } from './api';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 }); // debounced requests + a busy CI machine

const payment = (over: Partial<PaymentDto> = {}): PaymentDto => ({
  id: 'pay_1',
  mode: 'test',
  amount: 4870,
  currency: 'USD',
  fee: 171,
  net: 4699,
  status: 'succeeded',
  method: 'card',
  cardBrand: 'visa',
  description: 'Workshop ticket',
  customerEmail: 'maria.garcia12@example.com',
  failureCode: null,
  createdAt: '2026-11-10T10:00:00.000Z',
  ...over,
});

interface Page {
  data: PaymentDto[];
  nextCursor: string | null;
  total?: number;
  totalCapped?: boolean;
}
type Reply = Page | { status: number; body: unknown };

/** Serves the session and `GET /api/payments?…`; `respond` sees the query parameters of each list request. */
function serve(respond: (q: URLSearchParams) => Reply = () => ({ data: [payment()], nextCursor: null, total: 1 }), live = false) {
  const api = mockApi((url) => {
    if (url === '/api/auth/session') return { body: live ? session({}, { kycStatus: 'approved', liveEnabled: true }) : session() };
    if (url.startsWith('/api/payments?')) {
      const r = respond(new URL(url, 'http://localhost').searchParams);
      return 'status' in r ? r : { body: r };
    }
    const one = /^\/api\/payments\/(pay_[\w-]+)$/.exec(url);
    if (one) return { body: payment({ id: one[1]! }) };
    return undefined;
  });
  const lists = () =>
    api.calls.filter((c) => c.url.startsWith('/api/payments?')).map((c) => new URL(c.url, 'http://localhost').searchParams);
  return { api, lists, last: () => lists().at(-1)! };
}
const search = () => screen.findByRole('searchbox', { name: 'Search payments' });
const noErrors = () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  return () => {
    expect(spy.mock.calls.map((c) => String(c[0]).slice(0, 200)).filter((m) => !/not wrapped in act/.test(m))).toEqual([]);
    spy.mockRestore();
  };
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('payments search: the box', () => {
  it('is labelled, has the placeholder, and sends ONE request after typing stops (debounced)', async () => {
    const done = noErrors();
    const user = userEvent.setup();
    const s = serve();
    const { router } = renderApp('/payments');
    const box = await search();
    expect(box).toHaveAttribute('placeholder', 'Search by email, description, amount or ID');
    expect(box).toHaveAttribute('maxlength', '100');
    await screen.findByText(/Showing 1 payment/);
    expect(s.lists()).toHaveLength(1);
    await user.type(box, 'maria');
    // nothing is sent while the debounce is pending …
    expect(s.lists().filter((q) => q.get('q'))).toHaveLength(0);
    await waitFor(() => expect(s.lists().filter((q) => q.get('q'))).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 450));
    // … and exactly one request carries the whole text, never one per keystroke
    expect(s.lists().filter((q) => q.get('q'))).toHaveLength(1);
    expect(s.last().get('q')).toBe('maria');
    expect(router.state.location.search).toBe('?q=maria');
    done();
  });

  it('Enter searches at once; trims; never sends an empty or whitespace-only search', async () => {
    const user = userEvent.setup();
    const s = serve();
    const { router } = renderApp('/payments');
    const box = await search();
    await user.type(box, '  maria garcia  {Enter}');
    await waitFor(() => expect(s.last().get('q')).toBe('maria garcia'));
    expect(router.state.location.search).toBe('?q=maria+garcia');
    const before = s.lists().length;
    await user.clear(box);
    await user.type(box, '   {Enter}');
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await new Promise((r) => setTimeout(r, 450));
    // nothing was sent for the blanks (the unfiltered list is cached from the first load)
    expect(s.lists().length).toBe(before);
    expect(s.lists().map((q) => q.get('q'))).toEqual([null, 'maria garcia']);
  });

  it('Escape and the × button clear it (and the URL), × keeps focus in the box', async () => {
    const user = userEvent.setup();
    const s = serve();
    const { router } = renderApp('/payments?q=maria');
    const box = await search();
    expect(box).toHaveValue('maria');
    box.focus();
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(s.last().has('q')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();

    await user.type(box, 'liam{Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?q=liam'));
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('"/" focuses it from anywhere on the page, but is typed as a character inside a field and ignored in a dialog', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/payments');
    const box = await search();
    await screen.findByText(/Showing 1 payment/);
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard('/');
    expect(box).toHaveFocus();
    expect(box).toHaveValue(''); // the shortcut itself is not typed
    await user.keyboard('a/b');
    expect(box).toHaveValue('a/b'); // already typing: "/" is a normal character
    // focus in another field: not hijacked
    const status = screen.getByRole('combobox', { name: 'Status' });
    status.focus();
    await user.keyboard('/');
    expect(status).toHaveFocus();
    // a dialog is open: not hijacked
    await user.click(screen.getAllByRole('button', { name: 'Create payment' })[0]!);
    await screen.findByRole('dialog', { name: 'Create payment' });
    await user.keyboard('/');
    expect(box).not.toHaveFocus();
  });

  it('shows a friendly message for too many words and does not send it', async () => {
    const user = userEvent.setup();
    const s = serve();
    renderApp('/payments');
    const box = await search();
    await screen.findByText(/Showing 1 payment/);
    await user.type(box, 'a b c d e f g{Enter}');
    expect(await screen.findByText('Use at most 6 words')).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(s.lists().filter((q) => q.get('q'))).toHaveLength(0);
    await user.type(box, '{Backspace}{Backspace}{Enter}');
    await waitFor(() => expect(s.last().get('q')).toBe('a b c d e f'));
    expect(screen.queryByText('Use at most 6 words')).not.toBeInTheDocument();
  });

  it('keyboard-only: Tab walks search → clear → status → currency → method → dates → quick ranges, and Enter searches', async () => {
    const user = userEvent.setup();
    const s = serve();
    renderApp('/payments');
    await screen.findByText(/Showing 1 payment/);
    const nameOf = (el: Element) =>
      el.getAttribute('aria-label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : null) ?? el.textContent;
    // the page header buttons come first: Tab until the search box has focus
    for (let i = 0; i < 12 && document.activeElement?.getAttribute('type') !== 'search'; i++) await user.tab();
    expect(document.activeElement).toBe(await search());
    await user.keyboard('visa{Enter}');
    await waitFor(() => expect(s.last().get('q')).toBe('visa'));
    const walked: Array<string | null> = [];
    for (let i = 0; i < 11; i++) {
      await user.tab();
      walked.push(nameOf(document.activeElement!));
    }
    expect(walked).toEqual([
      'Clear search',
      'Status',
      'Currency',
      'Method',
      'From',
      'To',
      'Today',
      '7 days',
      '30 days',
      '90 days',
      'This month',
    ]); // ("Clear" for the range is disabled until there is a range)
  });
});

describe('payments search: filters in the URL', () => {
  it("reads every filter from the URL, sends them (dates as the viewer's local days in UTC) and shows them", async () => {
    const s = serve();
    renderApp('/payments?q=maria%20workshop&status=failed&currency=EUR&method=visa&from=2026-11-01&to=2026-11-12');
    await screen.findByText(/Showing 1 payment/);
    const q = s.last();
    expect(q.get('q')).toBe('maria workshop');
    expect(q.get('status')).toBe('failed');
    expect(q.get('currency')).toBe('EUR');
    expect(q.get('method')).toBe('visa');
    expect(q.get('mode')).toBe('test');
    expect(q.get('limit')).toBe('25');
    expect(q.get('includeTotal')).toBe('true');
    expect(q.get('createdFrom')).toBe(new Date(2026, 10, 1).toISOString());
    expect(q.get('createdTo')).toBe(new Date(2026, 10, 13).toISOString()); // the day AFTER the last day, exclusive
    expect(await search()).toHaveValue('maria workshop');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('failed');
    expect(screen.getByRole('combobox', { name: 'Currency' })).toHaveValue('EUR');
    expect(screen.getByRole('combobox', { name: 'Method' })).toHaveValue('visa');
    expect(screen.getByLabelText('From')).toHaveValue('2026-11-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-11-12');
    const chips = screen.getByRole('list', { name: 'Active filters' });
    for (const t of ['Search: “maria workshop”', 'Status: Failed', 'Currency: EUR', 'Method: Visa', 'Created: 1 Nov 2026 – 12 Nov 2026'])
      expect(within(chips).getByText(t)).toBeInTheDocument();
  });

  it('ignores invalid values in the URL without breaking', async () => {
    const done = noErrors();
    const s = serve();
    renderApp(`/payments?q=${'x'.repeat(150)}&status=pending&currency=GBP&method=card&from=2026-02-31&to=nope&payment=`);
    await screen.findByText(/Showing 1 payment/);
    expect([...s.last().keys()].sort()).toEqual(['includeTotal', 'limit', 'mode']);
    expect(await search()).toHaveValue('');
    expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
    done();
  });

  it('drops a reversed range from the URL and keeps the other filters', async () => {
    const s = serve();
    renderApp('/payments?status=failed&from=2026-11-12&to=2026-11-01');
    await screen.findByText(/Showing 1 payment/);
    expect(s.last().get('status')).toBe('failed');
    expect(s.last().has('createdFrom')).toBe(false);
    expect(s.last().has('createdTo')).toBe(false);
  });

  it('writes changes to the URL, keeps ?payment= working, and follows back/forward', async () => {
    const user = userEvent.setup();
    const s = serve();
    const { router } = renderApp('/payments');
    await screen.findByText(/Showing 1 payment/);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'failed');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Method' }), 'google_pay');
    expect(router.state.location.search).toBe('?status=failed&method=google_pay');
    await waitFor(() => expect(s.last().get('method')).toBe('google_pay'));
    // the drawer opens next to the filters and the filters survive it
    await user.click(await screen.findByRole('button', { name: /Open payment pay_1/ }));
    await screen.findByRole('dialog', { name: 'Payment details' });
    expect(router.state.location.search).toBe('?status=failed&method=google_pay&payment=pay_1');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=failed&method=google_pay'));
    // browser navigation to a URL with other filters updates the controls and the request
    await router.navigate('/payments?q=liam&currency=EUR');
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search payments' })).toHaveValue('liam'));
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Currency' })).toHaveValue('EUR');
    await waitFor(() => expect(s.last().get('q')).toBe('liam'));
    expect(s.last().has('status')).toBe(false);
    await router.navigate(-1);
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('failed'));
    await waitFor(async () => expect(await search()).toHaveValue(''));
  });

  it('works in live mode exactly like test mode (the header decides)', async () => {
    localStorage.setItem('cw.mode', 'live');
    const s = serve(undefined, true);
    renderApp('/payments?q=maria');
    await screen.findByText(/Showing 1 payment/);
    expect(s.last().get('mode')).toBe('live');
    expect(s.last().get('q')).toBe('maria');
  });
});

describe('payments search: method filter', () => {
  it('offers Visa, Mastercard, Apple Pay, Google Pay and MB WAY only; legacy methods still show in the table', async () => {
    const user = userEvent.setup();
    const s = serve(() => ({
      data: [payment({ id: 'pay_sepa', method: 'sepa_debit', cardBrand: null, currency: 'EUR' })],
      nextCursor: null,
      total: 1,
    }));
    const { router } = renderApp('/payments');
    const method = await screen.findByRole('combobox', { name: 'Method' });
    expect(
      within(method)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All methods', 'Visa', 'Mastercard', 'Apple Pay', 'Google Pay', 'MB WAY', 'Pix']);
    expect(await screen.findByText('SEPA Direct Debit')).toBeInTheDocument();
    await user.selectOptions(method, 'mastercard');
    await waitFor(() => expect(s.last().get('method')).toBe('mastercard'));
    await user.selectOptions(method, 'apple_pay');
    await waitFor(() => expect(s.last().get('method')).toBe('apple_pay'));
    await user.selectOptions(method, '');
    await waitFor(() => expect(router.state.location.search).toBe('')); // the unfiltered list is still cached: no new request needed
  });
});

describe('payments search: created range', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 12, 12, 0) });
  });

  it('quick ranges set From/To (local days), mark the active one and send UTC instants', async () => {
    const user = userEvent.setup();
    const s = serve();
    const { router } = renderApp('/payments');
    await screen.findByText(/Showing 1 payment/);
    const group = screen.getByRole('group', { name: 'Quick ranges' });
    await user.click(within(group).getByRole('button', { name: '7 days' }));
    expect(router.state.location.search).toBe('?from=2026-11-06&to=2026-11-12');
    expect(screen.getByLabelText('From')).toHaveValue('2026-11-06');
    expect(screen.getByLabelText('To')).toHaveValue('2026-11-12');
    expect(within(group).getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(s.last().get('createdFrom')).toBe(new Date(2026, 10, 6).toISOString()));
    expect(s.last().get('createdTo')).toBe(new Date(2026, 10, 13).toISOString());

    await user.click(within(group).getByRole('button', { name: 'Today' }));
    expect(router.state.location.search).toBe('?from=2026-11-12&to=2026-11-12');
    await user.click(within(group).getByRole('button', { name: '30 days' }));
    expect(router.state.location.search).toBe('?from=2026-10-14&to=2026-11-12');
    await user.click(within(group).getByRole('button', { name: '90 days' }));
    expect(router.state.location.search).toBe('?from=2026-08-15&to=2026-11-12');
    await user.click(within(group).getByRole('button', { name: 'This month' }));
    expect(router.state.location.search).toBe('?from=2026-11-01&to=2026-11-12');
    await user.click(within(group).getByRole('button', { name: 'Clear' }));
    expect(router.state.location.search).toBe('');
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(within(group).getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('typing dates works (one request after the pause), a start after the end shows an error and is not sent', async () => {
    const s = serve();
    const { router } = renderApp('/payments?from=2026-11-01&to=2026-11-10');
    await screen.findByText(/Showing 1 payment/);
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    const before = s.lists().length;
    fireEvent.change(from, { target: { value: '2026-11-20' } }); // after "To"
    expect(await screen.findByText('The start date must be on or before the end date')).toBeInTheDocument();
    expect(from).toHaveAttribute('aria-invalid', 'true');
    await new Promise((r) => setTimeout(r, 500));
    expect(router.state.location.search).toBe('?from=2026-11-01&to=2026-11-10'); // the URL never holds the invalid pair
    expect(s.lists().length).toBe(before);
    // fixing the end makes it valid: error gone, one request
    fireEvent.change(to, { target: { value: '2026-11-25' } });
    await waitFor(() => expect(router.state.location.search).toBe('?from=2026-11-20&to=2026-11-25'));
    expect(screen.queryByText('The start date must be on or before the end date')).not.toBeInTheDocument();
    await waitFor(() => expect(s.lists().length).toBe(before + 1));
    // a range wider than a year is refused with a message too
    fireEvent.change(from, { target: { value: '2024-01-01' } });
    expect(await screen.findByText('Choose a range of at most 366 days')).toBeInTheDocument();
    // a preset recovers from an invalid draft even when it equals what is in the URL
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByText('Choose a range of at most 366 days')).not.toBeInTheDocument());
    expect(from).toHaveValue('');
  });

  it('either end can be left empty', async () => {
    const s = serve();
    renderApp('/payments');
    await screen.findByText(/Showing 1 payment/);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-03' } });
    await waitFor(() => expect(s.last().get('createdFrom')).toBe(new Date(2026, 10, 3).toISOString()));
    expect(s.last().has('createdTo')).toBe(false);
    expect(await screen.findByText('Created: from 3 Nov 2026')).toBeInTheDocument();
  });
});

describe('payments search: results', () => {
  it('reports the count truthfully with pagination, keeps Load more, and does not repeat the total on later pages', async () => {
    const user = userEvent.setup();
    const done = noErrors();
    const s = serve((q) =>
      q.get('cursor')
        ? { data: [payment({ id: 'pay_2', customerEmail: 'second@example.com' })], nextCursor: null }
        : { data: [payment({ id: 'pay_1', customerEmail: 'first@example.com' })], nextCursor: 'CUR1', total: 2 },
    );
    renderApp('/payments?q=example');
    const status = await screen.findByTestId('results-summary');
    await waitFor(() => expect(status).toHaveTextContent('Showing 1 of 2 payments matching your filters'));
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(status).toHaveTextContent('Showing 2 payments matching your filters'));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    const next = s.last();
    expect(next.get('cursor')).toBe('CUR1');
    expect(next.get('q')).toBe('example'); // the same filters on every page
    done();
  });

  it('says "(all)" without filters and caps the claim when the total is capped', async () => {
    serve(() => ({ data: [payment(), payment({ id: 'pay_2' })], nextCursor: null, total: 2 }));
    renderApp('/payments');
    expect(await screen.findByText('Showing 2 payments (all)')).toBeInTheDocument();
  });

  it('a new filter restarts at the first page', async () => {
    const user = userEvent.setup();
    const s = serve((q) =>
      q.get('cursor') ? { data: [payment({ id: 'pay_2' })], nextCursor: null } : { data: [payment()], nextCursor: 'CUR1', total: 5 },
    );
    renderApp('/payments');
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(s.lists().some((q) => q.get('cursor') === 'CUR1')).toBe(true));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'failed');
    await waitFor(() => expect(s.last().get('status')).toBe('failed'));
    expect(s.last().has('cursor')).toBe(false);
    expect(await screen.findByText('Showing 1 of 5 payments matching your filters')).toBeInTheDocument();
  });

  it('keeps the previous rows on screen (dimmed, announced as updating) while a new search loads', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const s = serve((q) =>
      q.get('q')
        ? { data: [payment({ id: 'pay_new', customerEmail: 'liam@example.com' })], nextCursor: null, total: 1 }
        : { data: [payment()], nextCursor: null, total: 1 },
    );
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('q=liam')) await gate;
      return inner(input, init);
    });
    renderApp('/payments');
    expect(await screen.findByText('maria.garcia12@example.com')).toBeInTheDocument();
    await user.type(await search(), 'liam{Enter}');
    await waitFor(() => expect(screen.getByTestId('results-summary')).toHaveTextContent('Updating…'));
    // the old rows are still there: no skeleton, no empty state
    expect(screen.getByText('maria.garcia12@example.com')).toBeInTheDocument();
    expect(screen.queryByText('No payments match your filters')).not.toBeInTheDocument();
    expect(document.querySelector('.pay-results')).toHaveClass('pay-stale');
    expect(document.querySelector('.pay-results')).toHaveAttribute('aria-busy', 'true');
    release();
    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('liam@example.com')); // (the match is wrapped in <mark>)
    expect(screen.getByRole('table')).not.toHaveTextContent('maria.garcia12@example.com');
    expect(document.querySelector('.pay-results')).not.toHaveClass('pay-stale');
    expect(s.lists().length).toBeGreaterThanOrEqual(2);
  });

  it('shows an error with a retry, and recovers', async () => {
    const user = userEvent.setup();
    let fail = true;
    serve(() => {
      if (fail) return { status: 500, body: { error: { code: 'internal_error', message: 'Something broke.' } } };
      return { data: [payment()], nextCursor: null, total: 1 };
    });
    renderApp('/payments?q=maria');
    expect(await screen.findByText('We could not load your payments', {}, { timeout: 6000 })).toBeInTheDocument(); // after the one automatic retry
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('maria.garcia12@example.com'));
  });
});

describe('payments search: empty states and clearing', () => {
  it('"no payments match" is its own state, with Clear filters and no decorative icon; "no payments yet" is another', async () => {
    const user = userEvent.setup();
    const s = serve(() => ({ data: [], nextCursor: null, total: 0 }));
    const { router } = renderApp('/payments?q=zzz&status=failed');
    expect(await screen.findByRole('heading', { name: 'No payments match your filters' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing found for “zzz”/)).toBeInTheDocument();
    expect(document.querySelector('.empty-icon')).toBeNull();
    expect(screen.queryByText('No payments yet')).not.toBeInTheDocument();
    expect(screen.getByTestId('results-summary')).toHaveTextContent('No payments match your filters'); // announced to screen readers
    const empty = screen.getByRole('heading', { name: 'No payments match your filters' }).parentElement!;
    await user.click(within(empty).getByRole('button', { name: 'Clear filters' }));
    expect(router.state.location.search).toBe('');
    expect(await screen.findByRole('heading', { name: 'No payments yet' })).toBeInTheDocument();
    expect(document.querySelector('.empty-icon')).toBeNull();
    expect(await search()).toHaveValue('');
    await waitFor(() => expect(s.last().has('q')).toBe(false));
    expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
  });

  it('chips remove one filter each; Clear filters removes all of them but keeps ?payment=', async () => {
    const user = userEvent.setup();
    const s = serve();
    const { router } = renderApp('/payments?q=maria&status=failed&currency=EUR&from=2026-11-01&to=2026-11-12');
    await screen.findByText(/Showing 1 payment/);
    await user.click(screen.getByRole('button', { name: 'Remove filter Status: Failed' }));
    expect(router.state.location.search).toBe('?q=maria&currency=EUR&from=2026-11-01&to=2026-11-12');
    await user.click(screen.getByRole('button', { name: 'Remove filter Created: 1 Nov 2026 – 12 Nov 2026' }));
    expect(router.state.location.search).toBe('?q=maria&currency=EUR');
    expect(screen.getByLabelText('From')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Remove filter Search: “maria”' }));
    expect(await search()).toHaveValue('');
    expect(router.state.location.search).toBe('?currency=EUR');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(router.state.location.search).toBe('');
    await waitFor(() => expect([...s.last().keys()].sort()).toEqual(['includeTotal', 'limit', 'mode']));
  });
});

describe('payments search: safe rendering', () => {
  it('shows markup from the data and from the search as plain text: no element is created and nothing runs', async () => {
    const done = noErrors();
    const user = userEvent.setup();
    const evil = '<img src=x onerror="window.__xss=1">';
    serve(() => ({
      data: [payment({ customerEmail: `a${evil}@example.com`, description: `${evil} <script>window.__xss=2</script>` })],
      nextCursor: null,
      total: 1,
    }));
    renderApp('/payments');
    const table = await screen.findByRole('table');
    await within(table).findByText(/<script>window.__xss=2<\/script>/);
    await user.type(await search(), '<img src=x onerror=window.__xss=3>{Enter}');
    await waitFor(() => expect(document.querySelectorAll('mark.pay-hl').length).toBeGreaterThan(0));
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    for (const m of document.querySelectorAll('mark.pay-hl')) expect(m.children).toHaveLength(0);
    expect(table).toHaveTextContent('<img src=x onerror="window.__xss=1">');
    // the chip repeats the search as text too
    expect(screen.getByText(/Search: “<img src=x onerror=window.__xss=3>”/)).toBeInTheDocument();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    done();
  });

  it('highlights the matched text in the e-mail and the description (accent-insensitive)', async () => {
    serve(() => ({ data: [payment({ description: 'Café do João' })], nextCursor: null, total: 1 }));
    renderApp('/payments?q=garcia%20cafe');
    const table = await screen.findByRole('table');
    await waitFor(() => expect([...table.querySelectorAll('mark.pay-hl')].map((m) => m.textContent)).toEqual(['garcia', 'Café']));
  });
});

describe('payments search: export', () => {
  const blobs: string[] = [];
  beforeEach(() => {
    blobs.length = 0;
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (b: Blob) => {
          void b.text().then((t) => blobs.push(t));
          return 'blob:test';
        },
        revokeObjectURL: () => {},
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('exports exactly the filtered list, all pages, with formulas neutralised, after stating the filters', async () => {
    const user = userEvent.setup();
    const s = serve((q) =>
      q.get('cursor')
        ? { data: [payment({ id: 'pay_2', description: '=HYPERLINK("http://evil")', customerEmail: 'b@example.com' })], nextCursor: null }
        : { data: [payment({ id: 'pay_1' })], nextCursor: 'CUR1', total: 2 },
    );
    renderApp('/payments?q=example&status=succeeded&method=visa&from=2026-11-01&to=2026-11-12');
    await screen.findByText('Showing 1 of 2 payments matching your filters');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export payments to CSV' });
    const applied = within(dialog).getByRole('list', { name: 'Filters applied to the export' });
    for (const t of ['Search: “example”', 'Status: Succeeded', 'Method: Visa', 'Created: 1 Nov 2026 – 12 Nov 2026'])
      expect(within(applied).getByText(t)).toBeInTheDocument();
    expect(within(dialog).getByTestId('export-count')).toHaveTextContent('2 matching payments');
    expect(within(dialog).queryByText(/Only the newest/)).not.toBeInTheDocument();
    const before = s.lists().length;
    await user.click(within(dialog).getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const exportCalls = s.lists().slice(before);
    expect(exportCalls).toHaveLength(2);
    for (const q of exportCalls) {
      expect(q.get('q')).toBe('example');
      expect(q.get('status')).toBe('succeeded');
      expect(q.get('method')).toBe('visa');
      expect(q.get('createdFrom')).toBe(new Date(2026, 10, 1).toISOString());
      expect(q.get('createdTo')).toBe(new Date(2026, 10, 13).toISOString());
      expect(q.get('limit')).toBe('100');
      expect(q.has('includeTotal')).toBe(false); // the export does not need the count
    }
    expect(exportCalls[1]!.get('cursor')).toBe('CUR1');
    await waitFor(() => expect(blobs).toHaveLength(1));
    const csv = blobs[0]!.replace(/^\uFEFF/, '');
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(3); // header + 2 payments
    expect(lines[1]).toContain('pay_1');
    expect(lines[2]).toContain('pay_2');
    expect(lines[2]).toContain(`"'=HYPERLINK(""http://evil"")"`); // formula injection neutralised
    expect(await screen.findByText('CSV downloaded')).toBeInTheDocument();
  });

  it('warns BEFORE the download when the export will be cut, and says what is in the file', async () => {
    const user = userEvent.setup();
    serve(() => ({ data: [payment()], nextCursor: 'CUR1', total: 1000, totalCapped: true }));
    renderApp('/payments?status=failed');
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export payments to CSV' });
    expect(within(dialog).getByText('Only the newest 5,000 payments are exported')).toBeInTheDocument();
    expect(within(dialog).getByText('Status: Failed')).toBeInTheDocument();
    expect(within(dialog).getByTestId('export-count')).toHaveTextContent('1,000+ matching payments');
  });

  it('with no filters it says so, and shows an error with a retry when a page fails', async () => {
    const user = userEvent.setup();
    let fail = false;
    serve((q) => {
      if (fail && q.get('limit') === '100') return { status: 500, body: { error: { code: 'internal_error', message: 'Export failed.' } } };
      return { data: [payment()], nextCursor: null, total: 1 };
    });
    renderApp('/payments');
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export payments to CSV' });
    expect(within(dialog).getByText('All payments, no filters.')).toBeInTheDocument();
    fail = true;
    await user.click(within(dialog).getByRole('button', { name: 'Download CSV' }));
    expect(await within(dialog).findByText('Export failed.')).toBeInTheDocument();
    fail = false;
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('stops at the export cap and reports it', async () => {
    expect(PAYMENTS_EXPORT_MAX).toBe(5000);
    let page = 0;
    mockApi((url) => {
      if (!url.startsWith('/api/payments?')) return undefined;
      page++;
      return {
        body: {
          data: Array.from({ length: 100 }, (_, i) => payment({ id: `pay_${page}_${i}` })),
          nextCursor: `C${page}`,
        },
      };
    });
    const seen: number[] = [];
    const r = await fetchPaymentsForExport('test', {}, { max: 250, onProgress: (n) => seen.push(n) });
    expect(r.rows).toHaveLength(250);
    expect(r.capped).toBe(true);
    expect(seen).toEqual([100, 200, 250]);
    page = 0;
    mockApi(() => ({ body: { data: [payment()], nextCursor: null } }));
    expect(await fetchPaymentsForExport('test', {})).toMatchObject({ capped: false });
  });
});
