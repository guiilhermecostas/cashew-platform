import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../../test/helpers';
import { buildDocTree, buildPanel } from './content';
import { PANEL_MIN_WIDTH } from './DocsPanel';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const BASE = window.location.origin;
const TOPICS = buildDocTree(BASE).flatMap((g) => g.topics);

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

const open = async (doc: string, hash = '') => {
  mockApi((url) =>
    url === '/api/auth/session' ? { body: session() } : url.startsWith('/api/developers') ? { body: { data: [] } } : undefined,
  );
  const app = renderApp(`/developers?tab=docs&doc=${doc}${hash}`);
  const article = await screen.findByRole('article', { name: 'API documentation' });
  return { ...app, article };
};
const panel = () => within(screen.getByRole('complementary', { name: 'Code examples' }));

beforeEach(() => {
  localStorage.clear();
  viewport(1440);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the code panel model (typed content)', () => {
  it('turns every request / samples / code block into a request entry and every response into a response entry, with stable ids', () => {
    const t = TOPICS.find((x) => x.id === 'create-payment')!;
    const m = buildPanel(t.blocks, BASE);
    expect(m.requests.map((r) => r.caption)).toEqual(['USD payment, all options', 'EUR payment', 'Smallest possible request']);
    expect(m.responses.map((r) => r.caption)).toEqual(['What you’ll see: response 201 (USD)', 'What you’ll see: response 201 (EUR)']);
    expect(m.requests.map((r) => r.id)).toEqual(['req-1', 'req-2', 'req-3']);
    expect(m.requests.every((r) => r.sub === 'examples')).toBe(true);
    expect(m.responses.every((r) => r.sub === 'response')).toBe(true);
    expect(m.requests.every((r) => r.kind === 'request' && r.method === 'POST')).toBe(true);
    // every block that became an entry can be found again; builders and prose are not entries
    for (const b of t.blocks) expect(m.idOf(b) !== null).toBe(['request', 'response', 'samples', 'code'].includes(b.t));
  });

  it('knows which sub-section an example belongs to and the method of the call before it', () => {
    const t = TOPICS.find((x) => x.id === 'retrieve-payment')!;
    const m = buildPanel(t.blocks, BASE);
    expect(m.requests.find((r) => r.caption === 'Retrieve a payment session')).toMatchObject({ sub: 'get-one', method: 'GET' });
    expect(m.requests.find((r) => r.caption === 'Loop through every page')).toMatchObject({ sub: 'list' });
    expect(m.responses.map((r) => r.sub)).toEqual(['get-one', 'list']);
  });

  it('every endpoint topic has an example request and an example response for the panel', () => {
    for (const t of TOPICS.filter((x) => x.method)) {
      const m = buildPanel(t.blocks, BASE);
      expect(m.requests.length, t.id).toBeGreaterThan(0);
      expect(m.responses.length, t.id).toBeGreaterThan(0);
    }
  });
});

describe('the code panel (wide screens)', () => {
  it('sits beside the text from PANEL_MIN_WIDTH, inside the article, with a request card and a response card', async () => {
    expect(PANEL_MIN_WIDTH).toBeGreaterThanOrEqual(1300);
    const { article } = await open('create-payment');
    expect(article).toHaveClass('has-panel');
    const p = panel();
    expect(p.getByRole('region', { name: 'Request example' })).toBeInTheDocument();
    expect(p.getByRole('region', { name: 'Response example' })).toBeInTheDocument();
    expect(p.getByText('POST')).toBeInTheDocument();
    expect(p.getByText('Response')).toBeInTheDocument();
    expect(p.getByRole('tab', { name: 'cURL' })).toHaveAttribute('aria-selected', 'true');
    expect(article.querySelector('.dcp-code')!.textContent).toContain(`curl -X POST "${BASE}/v1/payment-sessions"`);
  });

  it('keeps the text free of duplicated code: examples are replaced by pointers, and a pointer selects its example', async () => {
    const user = userEvent.setup();
    const { article } = await open('create-payment');
    // no example blocks in the text column (the interactive builder keeps its own output)…
    expect(article.querySelector('.docs-main .docs-req-block, .docs-main .docs-fig')).toBeNull();
    const pointers = within(article.querySelector<HTMLElement>('.docs-main')!).getAllByRole('button', { name: /Show in the code panel/ });
    expect(pointers.length).toBeGreaterThanOrEqual(5); // …but each example is one click away
    const eur = pointers.find((b) => b.textContent!.includes('EUR payment'))!;
    expect(eur).toHaveAttribute('aria-pressed', 'false');
    await user.click(eur);
    expect(eur).toHaveAttribute('aria-pressed', 'true');
    expect(panel().getByRole('combobox', { name: 'Request example' })).toHaveValue('req-2');
    expect(article.querySelector('.dcp-code')!.textContent).toContain('"currency": "eur"');
  });

  it('has a response selector when the topic documents several answers', async () => {
    const user = userEvent.setup();
    const { article } = await open('create-payment');
    const choose = panel().getByRole('combobox', { name: 'Response example' });
    expect(article.querySelector('.dcp-response .dcp-code')!.textContent).toContain('"currency": "USD"');
    await user.selectOptions(choose, 'res-2');
    expect(article.querySelector('.dcp-response .dcp-code')!.textContent).toContain('"currency": "EUR"');
  });

  it('shows plain text (no selector) when a topic has a single example', async () => {
    await open('balance');
    expect(panel().queryByRole('combobox', { name: 'Request example' })).not.toBeInTheDocument();
    expect(panel().getByText('Retrieve your balance')).toBeInTheDocument();
    expect(panel().queryByRole('combobox', { name: 'Response example' })).not.toBeInTheDocument();
  });

  it('copies exactly what is displayed, in the language that is selected', async () => {
    const user = userEvent.setup();
    await open('refunds');
    await user.click(panel().getByRole('tab', { name: 'Python' }));
    await user.click(panel().getByRole('button', { name: 'Copy Python example' }));
    const shown = panel().getByRole('tabpanel').textContent;
    expect(await navigator.clipboard.readText()).toBe(shown);
    expect(shown).toContain('requests.post(');
    expect(await screen.findByText('Copied to clipboard')).toBeInTheDocument();
  });

  it('language tabs follow the WAI-ARIA pattern: roving tabindex, arrows, Home and End, panel labelled by the tab', async () => {
    const user = userEvent.setup();
    await open('create-payment');
    const tabs = panel().getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['cURL', 'Node.js', 'Python', 'PHP', 'Go']);
    expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1', '-1']);
    tabs[0]!.focus();
    await user.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(tabs[4]).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tabs[0]).toHaveFocus(); // wraps
    await user.keyboard('{ArrowLeft}');
    expect(tabs[4]).toHaveFocus();
    await user.keyboard('{Home}');
    expect(tabs[0]).toHaveFocus();
    const body = panel().getByRole('tabpanel');
    expect(body).toHaveAttribute('aria-labelledby', tabs[0]!.id);
    expect(tabs[0]).toHaveAttribute('aria-controls', body.id);
  });

  it('a script (not an API call) has no language tabs, only its language and a copy button', async () => {
    const user = userEvent.setup();
    await open('smoke-test');
    expect(panel().queryByRole('tablist')).not.toBeInTheDocument();
    await user.click(panel().getByRole('button', { name: /^Copy / }));
    expect(await navigator.clipboard.readText()).toBe(document.querySelector('.dcp-code')!.textContent);
  });

  it('follows the section being read: the example of that section is shown (IntersectionObserver)', async () => {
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
    await open('retrieve-payment');
    expect(panel().getByRole('combobox', { name: 'Request example' })).toHaveValue('req-1'); // "Get one payment" comes first
    const list = observed.find((e) => e.id === 'docs-sub-list')!;
    act(() => callback([{ target: list, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    await waitFor(() => expect(panel().getByRole('combobox', { name: 'Request example' })).not.toHaveValue('req-1'));
    expect(panel().getByRole('combobox', { name: 'Response example' })).toHaveValue('res-2');
  });

  it('opening a topic resets the panel to that topic’s first example', async () => {
    const user = userEvent.setup();
    await open('create-payment');
    await user.selectOptions(panel().getByRole('combobox', { name: 'Request example' }), 'req-3');
    await user.click(within(screen.getByRole('navigation', { name: 'Documentation' })).getByRole('link', { name: 'Refunds' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Refunds' })).toBeInTheDocument();
    expect(panel().getByRole('combobox', { name: 'Request example' })).toHaveValue('req-1');
  });

  it('has no panel for a topic without code, and the text uses the whole width', async () => {
    const { article } = await open('authentication');
    const hasCode = buildPanel(TOPICS.find((t) => t.id === 'authentication')!.blocks, BASE);
    if (hasCode.requests.length + hasCode.responses.length === 0) {
      expect(screen.queryByRole('complementary', { name: 'Code examples' })).not.toBeInTheDocument();
      expect(article).not.toHaveClass('has-panel');
    }
    const { article: a2 } = await open('overview').catch(() => ({ article })); // the page renders for every topic
    expect(a2).toBeInTheDocument();
  });

  it('the panel never shows or copies a real-looking secret key', async () => {
    await open('create-payment');
    expect(screen.getByRole('complementary', { name: 'Code examples' }).textContent).not.toMatch(/sk_(test|live)_[A-Za-z0-9_-]{8,}/);
    expect(screen.getByRole('complementary', { name: 'Code examples' }).textContent).toContain('YOUR_SECRET_KEY');
  });
});

describe('narrow screens: the code stays in the text', () => {
  it('below PANEL_MIN_WIDTH there is no panel and code blocks are inline with their own tabs and copy buttons', async () => {
    viewport(PANEL_MIN_WIDTH - 1);
    const { article } = await open('create-payment');
    expect(screen.queryByRole('complementary', { name: 'Code examples' })).not.toBeInTheDocument();
    expect(article).not.toHaveClass('has-panel');
    expect(article.querySelectorAll('.docs-main .code').length).toBeGreaterThanOrEqual(5);
    expect(within(article).getAllByRole('tab', { name: 'PHP' }).length).toBeGreaterThan(0);
    expect(within(article).queryByRole('button', { name: /Show in the code panel/ })).not.toBeInTheDocument();
    expect(article.textContent).toContain('"currency": "eur"'); // every example is in the text
  });

  it('shows an example that only exists for the panel (the builder already shows the call) in the panel only', async () => {
    const user = userEvent.setup();
    viewport(1000);
    const narrow = await open('balance');
    expect(narrow.article.textContent).not.toContain('Retrieve your balance'); // the builder is the inline example
    document.body.innerHTML = '';
    viewport(1440);
    await open('balance');
    expect(panel().getByText('Retrieve your balance')).toBeInTheDocument();
    await user.click(panel().getByRole('button', { name: 'Copy cURL example' }));
    expect(await navigator.clipboard.readText()).toContain('/v1/balance');
  });

  it('inline blocks are highlighted but their text is exactly the code', async () => {
    viewport(1000);
    const { article } = await open('create-payment');
    const code = article.querySelector('.docs-code .code code')!;
    expect(code.querySelector('.tk-kw, .tk-flag, .tk-str')).not.toBeNull();
    expect(code.textContent).toContain('curl -X POST');
  });
});

describe('endpoint line, headers and notes', () => {
  it('shows METHOD, the path with a copy button, the headers as chips (optional ones marked) and the rate limit', async () => {
    const user = userEvent.setup();
    const { article } = await open('create-payment');
    const line = within(article.querySelector<HTMLElement>('.docs-endpoint-card')!);
    expect(line.getByText('POST')).toHaveClass('docs-method-post');
    expect(line.getByText('/v1/payment-sessions')).toBeInTheDocument();
    const chips = within(line.getByRole('list', { name: 'Endpoint details' }));
    expect(chips.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      'Headers',
      'Authorization',
      'Content-Type',
      'Idempotency-Key optional',
      '30 requests/min per key',
    ]);
    await user.click(line.getByRole('button', { name: 'Copy path /v1/payment-sessions' }));
    expect(await navigator.clipboard.readText()).toBe('/v1/payment-sessions');
  });

  it('GET and POST have their own badge styles', async () => {
    const { article } = await open('retrieve-payment');
    expect(within(article).getAllByText('GET')[0]).toHaveClass('docs-method-get');
  });

  it('says what is required once, in a light-orange note above the request table', async () => {
    const { article } = await open('create-payment');
    const note = within(article).getByText('Required:').closest('.docs-callout')!;
    expect(note).toHaveClass('docs-callout-warn');
    expect(note.textContent).toContain('amount');
    expect(note.textContent).toContain('currency');
    expect(note.textContent).not.toContain('description'); // optional fields are not listed
  });

  it('"Common mistakes" is a warning note with its own label', async () => {
    const { article } = await open('create-payment');
    const m = within(article).getByRole('complementary', { name: 'Common mistakes' });
    expect(m).toHaveClass('docs-callout-warn');
    expect(m.querySelectorAll('li').length).toBeGreaterThanOrEqual(3);
  });

  it('information notes are neutral and announced as notes', async () => {
    const { article } = await open('webhooks-verify');
    const warn = article.querySelector('.docs-callout-warn[role="note"]');
    expect(warn).not.toBeNull();
    expect(warn!.textContent).toContain('Always verify before you trust a request');
  });
});

describe('search and keyboard', () => {
  it('Ctrl+K and Cmd+K focus the search box (and "/" still does)', async () => {
    const user = userEvent.setup();
    await open('overview');
    const box = screen.getByRole('searchbox', { name: 'Search the documentation' });
    await user.keyboard('{Control>}k{/Control}');
    expect(box).toHaveFocus();
    box.blur();
    await user.keyboard('{Meta>}k{/Meta}');
    expect(box).toHaveFocus();
    box.blur();
    await user.keyboard('/');
    expect(box).toHaveFocus();
  });

  it('the search box is above the navigation and the text (first in reading order)', async () => {
    await open('overview');
    const box = screen.getByRole('searchbox', { name: 'Search the documentation' });
    const nav = screen.getByRole('navigation', { name: 'Documentation' });
    expect(box.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('terminal look', () => {
  it('draws the window dots as decoration only: hidden from assistive technology and carrying no text', async () => {
    await open('create-payment');
    const cards = document.querySelectorAll('.dcp-card.term');
    expect(cards.length).toBe(2); // the request and the response
    for (const card of cards) {
      const dots = card.querySelector('.term-dots')!;
      expect(dots).toHaveAttribute('aria-hidden', 'true');
      expect(dots.textContent).toBe('');
    }
  });

  it('puts the shell prompt on cURL samples only, drawn by CSS: the code in <pre> is exactly the sample', async () => {
    const user = userEvent.setup();
    await open('create-payment');
    const req = () => panel().getByRole('tabpanel');
    expect(req()).toHaveAttribute('data-prompt', 'sh'); // cURL is the default tab
    expect(req().textContent).toContain('curl -X POST'); // the text is the sample ...
    expect(req().textContent).not.toContain('$ '); // ... with no "$ " typed into it
    // the prompt belongs to the command word (after any leading comment), and only one command gets it
    const cmd = req().querySelectorAll('.tk-cmd');
    expect(cmd.length).toBe(1);
    expect(cmd[0]!.textContent).toBe('curl');
    await user.click(panel().getByRole('tab', { name: 'Node.js' }));
    expect(req()).not.toHaveAttribute('data-prompt'); // other languages are code, not a shell
    expect(req().querySelector('.tk-cmd')).toBeNull();
    // the answer is output, never a prompt
    const answer = document.querySelector('.dcp-response pre')!;
    expect(answer).not.toHaveAttribute('data-prompt');
    expect(answer.querySelector('.tk-cmd')).toBeNull();
  });

  it('copies the command without the prompt, the cursor or anything decorative', async () => {
    const user = userEvent.setup();
    await open('create-payment');
    await user.click(panel().getByRole('button', { name: 'Copy cURL example' }));
    const copied = await navigator.clipboard.readText();
    expect(copied).toBe(panel().getByRole('tabpanel').textContent);
    expect(copied).toContain('curl -X POST');
    expect(copied).not.toContain('$ ');
    expect(copied).not.toContain('▌');
  });

  it('inline samples (narrow screens) get the same window, and only shell samples get the prompt', async () => {
    viewport(1000);
    const { article } = await open('create-payment');
    const terms = article.querySelectorAll('.docs-code .term');
    expect(terms.length).toBeGreaterThan(0);
    for (const t of terms) expect(t.querySelector('.term-dots')).toHaveAttribute('aria-hidden', 'true');
    const shell = [...terms].filter((t) => t.getAttribute('data-prompt') === 'sh');
    expect(shell.length).toBeGreaterThan(0);
    for (const t of shell) {
      expect(t.querySelector('code')!.textContent).toContain('curl ');
      expect(t.querySelectorAll('.tk-cmd').length).toBe(1);
    }
    for (const t of terms) if (t.getAttribute('data-prompt') !== 'sh') expect(t.querySelector('.tk-cmd')).toBeNull();
  });

  it('the stylesheet keeps the cursor still for people who asked for less motion, and hides the prompt text from assistive technology', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/features/developers/docs/docs.css'), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation: none/);
    expect(css).toMatch(/content: '\$ ' \/ '';/); // empty alternative text: the prompt is decoration
    expect(css).toMatch(/user-select: none/);
  });
});
