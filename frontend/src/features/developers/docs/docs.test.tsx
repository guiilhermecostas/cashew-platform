import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_CARDS } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../../test/helpers';
import { buildDocTree, buildSections } from './content';
import { LLM_FILENAME, buildLlmMarkdown } from './content/llm';
import { sanitizeFilename } from './download';
import { searchTopics } from './SearchResults';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const api = (live = false) =>
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: live ? session({}, { kycStatus: 'approved', liveEnabled: true }) : session() };
    if (url === '/api/developers/keys') return { body: { data: [] } };
    if (url === '/api/developers/webhooks') return { body: { data: [] } };
    return undefined;
  });

const BASE = window.location.origin;
const TREE = buildDocTree(BASE);
const TOPICS = TREE.flatMap((g) => g.topics);
const topic = (id: string) => TOPICS.find((t) => t.id === id)!;

/** jsdom has no layout: answer `(min-width: Npx)` queries as if the window were `width` pixels wide. */
function viewport(width: number) {
  window.matchMedia = ((q: string) => {
    const min = /min-width:\s*(\d+)px/.exec(q);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: q,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    };
  }) as typeof window.matchMedia;
}

const open = async (doc = 'overview', hash = '') => {
  api();
  const app = renderApp(`/developers?tab=docs${doc ? `&doc=${doc}` : ''}${hash}`);
  const article = await screen.findByRole('article', { name: 'API documentation' });
  return { ...app, article };
};
const here = (router: { state: { location: { pathname: string; search: string; hash: string } } }) => {
  const l = router.state.location;
  return `${l.pathname}${l.search}${l.hash}`;
};
const nav = () => screen.getByRole('navigation', { name: 'Documentation' });
const heading = (name: string) => screen.getByRole('heading', { level: 2, name });

beforeEach(() => {
  localStorage.clear();
  viewport(1400);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the tab and the topic tree (typed content)', () => {
  it('has four tabs: API keys, Webhooks, Documentation and Example project', async () => {
    api();
    renderApp('/developers?tab=docs');
    const tabs = within(await screen.findByRole('tablist', { name: 'Developer sections' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['API keys', 'Webhooks', 'Documentation', 'Example project']);
  });

  it('groups every topic exactly once, in the planned order, with unique ids', () => {
    expect(TREE.map((g) => g.title)).toEqual([
      'Get started',
      'Cards',
      'Local payments',
      'Payments API',
      'Account',
      'Webhooks',
      'Testing',
      'Results & reliability',
      'Launch',
      'Tools',
    ]);
    expect(TREE.find((g) => g.id === 'payments')!.topics.map((t) => t.title)).toEqual([
      'Create a payment',
      'Retrieve a payment',
      'Hosted checkout',
      'Idempotency & retries',
      'Refunds',
    ]);
    expect(new Set(TOPICS.map((t) => t.id)).size).toBe(TOPICS.length);
    expect(buildSections(BASE).map((s) => s.id)).toEqual(TOPICS.map((t) => t.id));
    expect(topic('create-payment').subs.map((s) => s.title)).toEqual([
      'Parameters',
      'Request builder',
      'Examples',
      'Response',
      'The payment session object & statuses',
    ]);
    expect(topic('retrieve-payment').subs.map((s) => s.title)).toEqual(['Get one payment', 'List, filter & paginate']);
    for (const t of TOPICS) expect(new Set(t.subs.map((s) => s.id)).size, t.id).toBe(t.subs.length);
  });
});

describe('navigation', () => {
  it('shows a left tree with every group and topic as real links, and marks the open topic', async () => {
    await open('create-payment');
    const n = within(nav());
    for (const g of TREE) {
      expect(n.getByText(g.title)).toBeInTheDocument();
      for (const t of g.topics)
        expect(n.getByRole('link', { name: t.title }), t.id).toHaveAttribute('href', `/developers?tab=docs&doc=${t.id}`);
    }
    expect(n.getByRole('link', { name: 'Create a payment' })).toHaveAttribute('aria-current', 'page');
    expect(n.getByRole('link', { name: 'Refunds' })).not.toHaveAttribute('aria-current');
    // the list stays short: sub-sections are under the subtitle ("On this page"), never in the tree
    for (const s of topic('create-payment').subs) expect(n.queryByRole('link', { name: s.title })).not.toBeInTheDocument();
  });

  it('shows the method of API topics as a badge that describes the link (and is not part of its name)', async () => {
    await open('create-payment');
    const n = within(nav());
    expect(n.getByRole('link', { name: 'Create a payment' })).toHaveAccessibleDescription('POST');
    expect(n.getByRole('link', { name: 'Retrieve a payment' })).toHaveAccessibleDescription('GET');
    expect(n.getByRole('link', { name: 'Refunds' })).toHaveAccessibleDescription('POST');
    expect(n.getByRole('link', { name: 'Balance' })).toHaveAccessibleDescription('GET');
    expect(n.getByRole('link', { name: 'MB WAY (Portugal)' })).toHaveAccessibleDescription('POST');
    expect(n.getByRole('link', { name: 'Pix (Brazil)' })).toHaveAccessibleDescription('POST');
    expect(n.getByRole('link', { name: 'Overview' })).not.toHaveAccessibleDescription();
    // exactly the topics that document an endpoint carry a badge
    const badged = TOPICS.filter((t) => t.method).map((t) => t.id);
    expect(badged).toEqual(['mbway', 'pix', 'create-payment', 'retrieve-payment', 'refunds', 'balance', 'pix-out']);
    expect(document.querySelectorAll('.docs-nav .docs-method')).toHaveLength(badged.length);
  });

  it('shows ONE topic at a time, with its group as an eyebrow above the title', async () => {
    const { article } = await open('refunds');
    expect(within(article).getByRole('heading', { level: 2, name: 'Refunds' })).toBeInTheDocument();
    expect(within(article).queryByRole('heading', { level: 2, name: 'Overview' })).not.toBeInTheDocument();
    expect(within(article).getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(article.querySelector('.docs-eyebrow')).toHaveTextContent('Payments API');
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Expand all|Collapse all/ })).not.toBeInTheDocument();
  });

  it('opens a topic from the tree: URL changes, heading gets focus, the page returns to the top', async () => {
    const user = userEvent.setup();
    const { router } = await open('overview');
    const scroll = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    scroll.mockClear();
    await user.click(within(nav()).getByRole('link', { name: 'Errors' }));
    expect(here(router)).toBe('/developers?tab=docs&doc=errors');
    await waitFor(() => expect(heading('Errors')).toHaveFocus());
    expect(scroll).toHaveBeenCalled();
    expect(screen.queryByRole('heading', { level: 2, name: 'Overview' })).not.toBeInTheDocument();
    expect(within(nav()).getByRole('link', { name: 'Errors' })).toHaveAttribute('aria-current', 'page');
  });

  it('does not move focus or scroll on the first render (only when you navigate)', async () => {
    const { article } = await open('errors');
    expect(within(article).getByRole('heading', { level: 2, name: 'Errors' })).not.toHaveFocus();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('works with the browser back and forward buttons', async () => {
    const user = userEvent.setup();
    const { router } = await open('overview');
    await user.click(within(nav()).getByRole('link', { name: 'Errors' }));
    await user.click(within(nav()).getByRole('link', { name: 'Refunds' }));
    expect(heading('Refunds')).toBeInTheDocument();
    await act(async () => void (await router.navigate(-1)));
    expect(await screen.findByRole('heading', { level: 2, name: 'Errors' })).toBeInTheDocument();
    await act(async () => void (await router.navigate(-1)));
    expect(await screen.findByRole('heading', { level: 2, name: 'Overview' })).toBeInTheDocument();
    await act(async () => void (await router.navigate(1)));
    expect(await screen.findByRole('heading', { level: 2, name: 'Errors' })).toBeInTheDocument();
  });

  it('deep links open the topic and scroll to the sub-section', async () => {
    await open('errors', '#rate-limited');
    expect(heading('Errors')).toBeInTheDocument();
    const target = document.getElementById('docs-sub-rate-limited')!;
    expect(target).toBeInTheDocument();
    expect(within(target).getByRole('heading', { level: 3, name: '429 rate_limited' })).toBeInTheDocument();
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    expect(
      within(screen.getByRole('navigation', { name: 'On this page' })).getByRole('link', { name: '429 rate_limited' }),
    ).toHaveAttribute('aria-current', 'location');
  });

  it('falls back to Overview for unknown ids, and understands old topic ids and #docs- links', async () => {
    await open('does-not-exist');
    expect(heading('Overview')).toBeInTheDocument();
    renderApp('/developers?tab=docs&doc=create');
    expect(await screen.findByRole('heading', { level: 2, name: 'Create a payment' })).toBeInTheDocument();
    renderApp('/developers?tab=docs#docs-errors');
    expect(await screen.findAllByRole('heading', { level: 2, name: 'Errors' })).not.toHaveLength(0);
    renderApp('/developers?tab=docs&doc=errors#nope');
    expect((await screen.findAllByRole('heading', { level: 2, name: 'Errors' })).length).toBeGreaterThan(0);
    expect(document.getElementById('docs-sub-nope')).toBeNull();
  });

  it('opens Overview when the URL has no topic at all', async () => {
    api();
    renderApp('/developers?tab=docs');
    expect(await screen.findByRole('heading', { level: 2, name: 'Overview' })).toBeInTheDocument();
  });

  it('has previous and next links that follow the tree order', async () => {
    const user = userEvent.setup();
    const { router } = await open('create-payment');
    const pager = screen.getByRole('navigation', { name: 'Previous and next topics' });
    expect(within(pager).getByRole('link', { name: /Previous\s*Pix \(Brazil\)/ })).toBeInTheDocument();
    const next = within(pager).getByRole('link', { name: /Next\s*Retrieve a payment/ });
    expect(next).toHaveAttribute('href', '/developers?tab=docs&doc=retrieve-payment');
    await user.click(next);
    expect(here(router)).toBe('/developers?tab=docs&doc=retrieve-payment');
    expect(await screen.findByRole('heading', { level: 2, name: 'Retrieve a payment' })).toBeInTheDocument();
  });

  it('the first topic has no previous link and the last has no next link', async () => {
    await open('overview');
    expect(screen.queryByRole('link', { name: /Previous/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Next\s*What do you want to accept\?/ })).toBeInTheDocument();
    cleanupAll();
    await open('use-with-ai');
    expect(screen.queryByRole('link', { name: /Next/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Previous\s*Going live/ })).toBeInTheDocument();
  });

  it('links inside the text open other topics through the router', async () => {
    const user = userEvent.setup();
    const { router } = await open('quickstart');
    const link = screen.getAllByRole('link', { name: 'Getting the result' }).find((a) => a.closest('.docs-main'))!;
    expect(link).toHaveAttribute('href', '/developers?tab=docs&doc=webhooks');
    await user.click(link);
    expect(here(router)).toBe('/developers?tab=docs&doc=webhooks');
  });

  it('copies a deep link to a topic and to a sub-section', async () => {
    const user = userEvent.setup();
    await open('create-payment');
    await user.click(screen.getByRole('button', { name: 'Copy link to Create a payment' }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/developers?tab=docs&doc=create-payment`);
    await user.click(screen.getByRole('button', { name: 'Copy link to Parameters' }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/developers?tab=docs&doc=create-payment#parameters`);
  });
});

describe('"On this page" and scroll-spy', () => {
  it('lists the sub-sections of the open topic in one compact line under the subtitle', async () => {
    const user = userEvent.setup();
    const { router } = await open('create-payment');
    const toc = within(screen.getByRole('navigation', { name: 'On this page' }));
    for (const s of topic('create-payment').subs)
      expect(toc.getByRole('link', { name: s.title })).toHaveAttribute('href', `/developers?tab=docs&doc=create-payment#${s.id}`);
    await user.click(toc.getByRole('link', { name: 'Response' }));
    expect(here(router)).toBe('/developers?tab=docs&doc=create-payment#response');
    expect(toc.getByRole('link', { name: 'Response' })).toHaveAttribute('aria-current', 'location');
  });

  it('has no list for topics without sub-sections', async () => {
    await open('balance');
    expect(screen.queryByRole('navigation', { name: 'On this page' })).not.toBeInTheDocument();
  });

  it('follows the section being read (IntersectionObserver)', async () => {
    let callback: IntersectionObserverCallback = () => {};
    const observed: Element[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          callback = cb;
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    await open('create-payment');
    expect(observed.map((e) => e.id)).toContain('docs-sub-examples');
    const el = observed.find((e) => e.id === 'docs-sub-examples')!;
    act(() => callback([{ target: el, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    const toc = within(screen.getByRole('navigation', { name: 'On this page' }));
    expect(toc.getByRole('link', { name: 'Examples' })).toHaveAttribute('aria-current', 'location');
    expect(toc.getByRole('link', { name: 'Parameters' })).not.toHaveAttribute('aria-current');
  });

  it('is the same compact line on medium screens, where the code stays in the text (no code panel)', async () => {
    viewport(1100);
    const { article } = await open('create-payment');
    expect(screen.getByRole('navigation', { name: 'On this page' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Code examples' })).not.toBeInTheDocument();
    expect(article).not.toHaveClass('has-panel');
    expect(within(nav()).getByRole('link', { name: 'Refunds' })).toBeInTheDocument(); // the tree is still beside the topic
  });
});

describe('small screens', () => {
  it('folds the tree into a "Browse topics" button that closes after you pick a topic', async () => {
    const user = userEvent.setup();
    viewport(390);
    const { router } = await open('create-payment');
    expect(screen.queryByRole('navigation', { name: 'Documentation' })).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: /Browse topics/ });
    expect(button).toHaveTextContent('Payments API › Create a payment');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(nav()).getByRole('link', { name: 'Balance' }));
    expect(here(router)).toBe('/developers?tab=docs&doc=balance');
    expect(screen.queryByRole('navigation', { name: 'Documentation' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 2, name: 'Balance' })).toBeInTheDocument();
  });
});

describe('search', () => {
  const box = () => screen.getByRole('searchbox', { name: 'Search the documentation' });

  it('finds topics across all groups, grouped like the tree and in reading order', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(box(), 'idempotency');
    const results = await screen.findByRole('region', { name: 'Search results' });
    expect(within(results).getByRole('region', { name: 'Payments API' })).toBeInTheDocument();
    expect(within(results).getByRole('link', { name: /Idempotency & retries/ })).toHaveAttribute(
      'href',
      '/developers?tab=docs&doc=idempotency',
    );
    expect(screen.queryByRole('article', { name: 'API documentation' })).not.toBeInTheDocument();
    const groups = within(results)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(groups).toEqual(TREE.map((g) => g.title).filter((t) => groups.includes(t)));
  });

  it('tells you which sub-section matched', () => {
    const hits = searchTopics(TREE, BASE, 'rate_limited');
    const errors = hits.flatMap((g) => g.hits).find((h) => h.topic === 'errors')!;
    expect(errors.sub?.id).toBe('codes'); // the first sub-section that mentions it
    expect(
      searchTopics(TREE, BASE, 'idempotency conflict')
        .flatMap((g) => g.hits)
        .map((h) => h.topic),
    ).toContain('errors');
    expect(searchTopics(TREE, BASE, '   ')).toEqual([]);
    expect(searchTopics(TREE, BASE, 'zzzzqqq')).toEqual([]);
  });

  it('is keyboard navigable: ArrowDown enters the results, arrows move, Enter opens, Escape clears', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    await user.type(box(), 'refund');
    const results = await screen.findByRole('region', { name: 'Search results' });
    const links = within(results).getAllByRole('link');
    expect(links.length).toBeGreaterThan(1);
    await user.keyboard('{ArrowDown}');
    expect(links[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(links[1]).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(links[0]).toHaveFocus();
    await user.keyboard('{End}');
    expect(links.at(-1)).toHaveFocus();
    await user.keyboard('{Home}');
    expect(links[0]).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(here(router)).toMatch(/^\/developers\?tab=docs&doc=[a-z-]+/);
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(await screen.findByRole('article', { name: 'API documentation' })).toBeInTheDocument();
  });

  it('Escape clears the search and keeps focus in the box', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(box(), 'idempotency');
    await screen.findByRole('region', { name: 'Search results' });
    await user.keyboard('{Escape}');
    expect(box()).toHaveValue('');
    expect(box()).toHaveFocus();
    expect(await screen.findByRole('article', { name: 'API documentation' })).toBeInTheDocument();
  });

  it('shows an empty state with a clear button', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(box(), 'zzzzqqq');
    expect(await screen.findByText('Nothing matches your search')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box()).toHaveValue('');
    expect(await screen.findByRole('heading', { level: 2, name: 'Overview' })).toBeInTheDocument();
  });

  it('"/" focuses the search box', async () => {
    const user = userEvent.setup();
    await open();
    await user.keyboard('/');
    expect(box()).toHaveFocus();
  });

  it('error codes can be found by their number', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(box(), '429');
    const results = await screen.findByRole('region', { name: 'Search results' });
    expect(within(results).getByRole('link', { name: /Errors/ })).toBeInTheDocument();
  });
});

describe('collapsible reference tables', () => {
  it('each one opens and closes on its own', async () => {
    const user = userEvent.setup();
    const { article } = await open('create-payment');
    const details = article.querySelector<HTMLDetailsElement>('details.docs-collapse')!;
    expect(details.open).toBe(false);
    await user.click(details.querySelector('summary')!);
    expect(details.open).toBe(true);
  });
});

describe('code samples and the language switcher (code panel on wide screens)', () => {
  it('shows the Bearer header, usd and eur and remembers the language (UI preference only)', async () => {
    const user = userEvent.setup();
    const { article } = await open('create-payment');
    const panel = within(screen.getByRole('complementary', { name: 'Code examples' }));
    expect(article.textContent).toContain('Authorization: Bearer YOUR_SECRET_KEY');
    expect(article.textContent).toContain('"currency": "usd"');
    // one example at a time: the EUR one is a choice away
    expect(article.textContent).not.toContain('"currency": "eur"');
    await user.selectOptions(panel.getByRole('combobox', { name: 'Request example' }), 'EUR payment');
    expect(article.textContent).toContain('"currency": "eur"');
    const tabs = panel.getByRole('tablist', { name: 'EUR payment: language' });
    expect(within(tabs).getByRole('tab', { name: 'Go' })).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: 'PHP' }));
    expect(article.textContent).toContain('CURLOPT_HTTPHEADER');
    expect(localStorage.getItem('cw.docs.lang')).toBe('php');
    await user.click(within(tabs).getByRole('tab', { name: 'Python' }));
    expect(article.textContent).toContain('"Authorization": "Bearer YOUR_SECRET_KEY"');
    expect(localStorage.getItem('cw.docs.lang')).toBe('python');
  });

  it('starts in the remembered language', async () => {
    localStorage.setItem('cw.docs.lang', 'go');
    const { article } = await open('create-payment');
    expect(within(screen.getByRole('complementary', { name: 'Code examples' })).getByRole('tab', { name: 'Go' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(article.textContent).toContain('http.NewRequest');
  });

  it('every code block has a copy button that copies exactly the code', async () => {
    const user = userEvent.setup();
    await open('create-payment');
    const panel = within(screen.getByRole('complementary', { name: 'Code examples' }));
    await user.click(panel.getByRole('button', { name: 'Copy cURL example' }));
    expect(await navigator.clipboard.readText()).toBe(panel.getByRole('tabpanel').textContent);
    await user.click(panel.getByRole('button', { name: /^Copy what you’ll see/i }));
    expect(await navigator.clipboard.readText()).toBe(document.querySelector('.dcp-response .dcp-code')!.textContent);
  });

  it('uses the origin as base url and never shows a real-looking secret key', async () => {
    const { article } = await open('create-payment');
    expect(article.textContent).toContain(`${BASE}/v1/payment-sessions`);
    expect(document.body.textContent).not.toMatch(/sk_(test|live)_[A-Za-z0-9_-]{8,}/);
  });

  it('documents test mode with copyable test cards', async () => {
    const user = userEvent.setup();
    const { article } = await open('test-mode');
    const table = within(article).getByRole('region', { name: 'Cash.ew test cards' });
    for (const c of TEST_CARDS) expect(within(table).getByText(c.number)).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Copy test card 4242 4242 4242 4242' }));
    expect(await navigator.clipboard.readText()).toBe('4242424242424242');
    expect(article.textContent).toContain('Simulated checkout');
  });

  it('explains webhooks versus polling and has the smoke test', async () => {
    const { article } = await open('webhooks');
    expect(within(article).getByText('Webhooks are the recommended way')).toBeInTheDocument();
    cleanupAll();
    const smoke = await open('smoke-test');
    expect(smoke.article.textContent).toContain('smoke.sh');
  });

  it('keeps the error table collapsible and complete', async () => {
    const { article } = await open('errors');
    const table = within(article).getByRole('region', { name: 'Error codes' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(8);
    expect(table.textContent).toContain('rate_limited');
  });
});

describe('request builder', () => {
  const builder = async () => {
    const { article } = await open('create-payment');
    return within(within(article).getByRole('region', { name: 'Request builder: Create a payment session' }));
  };

  it('regenerates the snippet as you type: major units become minor units, currency is lower case', async () => {
    const user = userEvent.setup();
    const b = await builder();
    const amount = b.getByLabelText('Amount (major units)');
    await user.clear(amount);
    await user.type(amount, '12.34');
    await user.selectOptions(b.getByLabelText('Currency'), 'eur');
    const code = () => document.querySelector('.docs-builder .code code')!.textContent!;
    expect(code()).toContain('"amount": 1234');
    expect(code()).toContain('"currency": "eur"');
    expect(code()).toContain('Authorization: Bearer YOUR_SECRET_KEY');
    expect(code()).toContain('Idempotency-Key: order-1042');
    await user.selectOptions(b.getByLabelText('Currency'), 'usd');
    expect(code()).toContain('"currency": "usd"');
    await user.click(b.getByRole('tab', { name: 'Go' }));
    expect(code()).toContain('http.NewRequest("POST"');
    expect(code()).toContain('"amount": 1234');
  });

  it('adds metadata, escapes quotes for the shell and validates like the API', async () => {
    const user = userEvent.setup();
    const b = await builder();
    const code = () => document.querySelector('.docs-builder .code code')!.textContent!;
    await user.click(b.getByRole('tab', { name: 'cURL' }));
    const desc = b.getByLabelText('Description');
    await user.clear(desc);
    await user.type(desc, "Ada's order");
    expect(code()).toContain(`Ada'\\''s order`);
    await user.click(b.getByRole('button', { name: 'Add metadata' }));
    await user.type(b.getByLabelText('Key 2'), 'plan');
    await user.type(b.getByLabelText('Value 2'), 'pro');
    expect(code()).toContain('"plan": "pro"');
    const amount = b.getByLabelText('Amount (major units)');
    await user.clear(amount);
    await user.type(amount, '1.234');
    expect(await b.findByText(/at most 2 decimals/)).toBeInTheDocument();
    expect(b.getByText('Fix the highlighted fields to see the code.')).toBeInTheDocument();
    await user.click(b.getByRole('button', { name: 'Reset' }));
    expect(code()).toContain('"amount": 2500');
  });

  it('follows the header mode: test key prefix in test mode, live key prefix in live mode', async () => {
    const b = await builder();
    expect(b.getByText('Test mode: sk_test_ key')).toBeInTheDocument();
    expect(document.querySelector('.docs-builder .code code')!.textContent).toContain('Test mode: use a key that starts with sk_test_');
  });

  it('shows live mode wording when the header is on Live', async () => {
    localStorage.setItem('cw.mode', 'live');
    api(true);
    renderApp('/developers?tab=docs&doc=create-payment');
    const article = await screen.findByRole('article', { name: 'API documentation' });
    const b = within(within(article).getByRole('region', { name: 'Request builder: Create a payment session' }));
    expect(b.getByText('Live mode: sk_live_ key')).toBeInTheDocument();
    expect(document.querySelector('.docs-builder .code code')!.textContent).toContain('sk_live_');
  });

  it('never offers an input for a secret key or card data', async () => {
    const { article } = await open('create-payment');
    for (const el of article.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
      expect([...(el.labels ?? [])].map((l) => l.textContent).join(' ') + (el.getAttribute('aria-label') ?? '')).not.toMatch(
        /secret|bearer|card number|cvc/i,
      );
    }
    for (const el of article.querySelectorAll<HTMLInputElement>('input')) {
      expect(el.getAttribute('autocomplete') ?? '').not.toMatch(/^cc-/);
      expect(el.type).not.toBe('password');
    }
    expect(article.textContent).toContain('Secret keys are never typed here');
  });

  it('has a builder for retrieve, list, refund and balance too', async () => {
    const user = userEvent.setup();
    const retrieve = (await open('retrieve-payment')).article;
    for (const t of ['Retrieve a payment session', 'List payment sessions'])
      expect(within(retrieve).getByRole('region', { name: `Request builder: ${t}` })).toBeInTheDocument();
    cleanupAll();
    const balance = (await open('balance')).article;
    expect(within(balance).getByRole('region', { name: 'Request builder: Retrieve your balance' })).toBeInTheDocument();
    cleanupAll();
    const article = (await open('refunds')).article;
    const refund = within(within(article).getByRole('region', { name: 'Request builder: Refund a payment' }));
    await user.click(refund.getByRole('tab', { name: 'cURL' }));
    expect(refund.getByRole('tabpanel')).toHaveTextContent('"amount": 1000');
    await user.clear(refund.getByLabelText('Amount (major units)'));
    expect(refund.getByRole('tabpanel')).toHaveTextContent("-d '{}'");
  });
});

describe('Use with AI', () => {
  it('is a topic of the Tools group', async () => {
    const { article } = await open('use-with-ai');
    expect(within(article).getByRole('heading', { level: 2, name: 'Use with AI' })).toBeInTheDocument();
    expect(document.querySelector('.docs-eyebrow')).toHaveTextContent('Tools');
  });

  it('copies the whole prompt and reference document', async () => {
    const user = userEvent.setup();
    await open('use-with-ai');
    await user.click(screen.getByRole('button', { name: 'Copy prompt' }));
    const text = await navigator.clipboard.readText();
    expect(text).toBe(buildLlmMarkdown(BASE));
    expect(text).toContain('Instructions for the AI assistant');
    expect(text).toContain('Authorization: Bearer YOUR_SECRET_KEY');
    expect(await screen.findByText('Prompt copied to clipboard')).toBeInTheDocument();
  });

  it('downloads cashew-llm.md as text/markdown with the generated content', async () => {
    const user = userEvent.setup();
    await open('use-with-ai');
    let blob: Blob | undefined;
    const create = vi.fn((b: Blob) => {
      blob = b;
      return 'blob:test';
    });
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    await user.click(screen.getByRole('button', { name: `Download ${LLM_FILENAME}` }));
    expect(name).toBe('cashew-llm.md');
    expect(blob!.type).toMatch(/^text\/markdown/);
    const body = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(blob!);
    });
    expect(body).toBe(buildLlmMarkdown(BASE));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:test'));
  });

  it('links the plain-text llms files and sanitises file names', async () => {
    await open('use-with-ai');
    expect(screen.getByRole('link', { name: '/llms.txt' })).toHaveAttribute('href', '/llms.txt');
    expect(screen.getByRole('link', { name: '/llms-full.txt' })).toHaveAttribute('href', '/llms-full.txt');
    expect(sanitizeFilename('../../etc/passwd')).toBe('etc-passwd');
    expect(sanitizeFilename('a b<c>.md')).toBe('a-b-c-.md');
    expect(sanitizeFilename('')).toBe('download.md');
    expect(sanitizeFilename('...')).toBe('download.md');
  });
});

describe('first payment checklist', () => {
  it('links to the dashboard steps and tracks progress', async () => {
    const user = userEvent.setup();
    const { article } = await open('first-payment');
    const sec = within(article);
    expect(sec.getByRole('link', { name: 'Open API keys' })).toHaveAttribute('href', '/developers');
    expect(sec.getByRole('link', { name: 'Create payment' })).toHaveAttribute('href', '/payments?create=1');
    expect(sec.getByText('0 of 5 done')).toBeInTheDocument();
    await user.click(sec.getByRole('checkbox', { name: 'Pick Test mode' }));
    expect(sec.getByText('1 of 5 done')).toBeInTheDocument();
  });
});

describe('Example project topic and tab link', () => {
  it('has a short topic in Get started that points at the Example project tab', async () => {
    const user = userEvent.setup();
    const { article, router } = await open('example-project');
    expect(within(nav()).getByRole('link', { name: 'Example project' })).toHaveAttribute('aria-current', 'page');
    const link = within(article).getByRole('link', { name: 'Open Example project' });
    expect(link).toHaveAttribute('href', '/developers?tab=example');
    await user.click(link);
    expect(here(router)).toBe('/developers?tab=example');
  });

  it('is reachable from the keys quickstart link and no longer says authentication is rolling out', async () => {
    const user = userEvent.setup();
    api();
    renderApp('/developers');
    expect(await screen.findByText(/Key authentication works on the/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/rolling out/i);
    await user.click(screen.getByRole('link', { name: 'Documentation tab' }));
    expect(await screen.findByRole('article', { name: 'API documentation' })).toBeInTheDocument();
  });
});

/** RTL renders into document.body; a second render in the same test needs a clean page first. */
function cleanupAll() {
  document.body.innerHTML = '';
}
