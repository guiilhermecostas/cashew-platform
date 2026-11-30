/**
 * WHITE-LABEL GUARD. Cash.ew is the payment API: merchants (and their customers) must never be told, or be able to infer from
 * anything they can READ, which card acquirer/processor sits behind it. This file fails when text a merchant or customer can read
 * names the processor or exposes provider-shaped tokens. Internal plumbing (imports, props, data-* attributes, code comments) is
 * NOT scanned: only documents and rendered text (visible text, aria-label, title, alt, placeholder, document.title).
 *
 * Allowed on purpose: Cash.ew's own `sk_test_` / `sk_live_` API-key prefixes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PIX_TEST_DOCUMENTS, TEST_CARDS, type CheckoutPublicDto, type PaymentDto, type PaymentSessionDto } from '@cashew/shared';
import { makeQueryClient } from '../app/providers';
import CompletePage from '../features/checkout/CompletePage';
import { BUILDERS, ERROR_ROWS, buildDocTree, buildSections, type Block, type DocSection } from '../features/developers/docs/content';
import { SOURCE_BASE_URL, projectFiles, zipEntries } from '../features/developers/example/project';
import { VARIANT_IDS } from '../features/developers/example/variants';
import { MASTER_PROMPT, buildLlmMarkdown, buildLlmsIndex } from '../features/developers/docs/content/llm';
import { emptyReport, makeReport } from '../features/kpi/kpi.fixture';
import { REPORT_FIXTURES, emptySales } from '../features/kpi/reports.fixture';
import { mockApi, renderApp, renderAppIn, session } from './helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

// The hosted checkout loads the processor's browser SDK internally: mocked here (it is invisible plumbing, not scanned text).
const sdk = vi.hoisted(() => ({ load: vi.fn(), confirm: vi.fn() }));
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: sdk.load }));
vi.mock('@stripe/react-stripe-js', async () => {
  const React = await import('react');
  return {
    Elements: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
    PaymentElement: ({ onReady }: { onReady?: () => void }) => {
      React.useEffect(() => onReady?.(), [onReady]);
      return React.createElement('div', { 'data-testid': 'card-fields' });
    },
    useStripe: () => ({ confirmPayment: sdk.confirm }),
    useElements: () => ({}),
  };
});

/** Forbidden in anything readable (case-insensitive). `\b` keeps ordinary words ("api_key", "before_…") from matching. */
const FORBIDDEN: ReadonlyArray<[string, RegExp]> = [
  ['processor name', /stripe/i],
  ['payment partner name (MB WAY)', /eagle/i],
  ['payment partner name (Pix)', /mangofy/i],
  ['"payment element"', /payment[\s_-]?element/i],
  ['client secret', /client[\s_-]?secret/i],
  ['publishable key', /publishable/i],
  ['payment intent', /payment[\s_-]?intent/i],
  ['pi_… token', /\bpi_[A-Za-z0-9]/i],
  // case-sensitive on purpose: Cash.ew's own YOUR_SECRET_KEY / CASHEW_SECRET_KEY placeholders are upper case and allowed
  ['…_secret_… token', /_secret_/],
  ['pk_test_/pk_live_ key', /\bpk_(test|live)_/i],
  ['re_… processor refund id', /\bre_[A-Za-z0-9]{6,}/i],
  ['webhook signing secret', /\bwhsec_/i],
  ['gateway', /gateway/i],
];

function violations(text: string): string[] {
  return FORBIDDEN.flatMap(([label, re]) => {
    const m = re.exec(text);
    return m ? [`${label}: "${text.slice(Math.max(0, m.index - 40), m.index + 60).replace(/\s+/g, ' ')}"`] : [];
  });
}
const expectClean = (what: string, text: string) => expect(violations(text), `${what} names the processor`).toEqual([]);

/** Everything a person can read on the page: text content plus the attributes assistive tech / tooltips expose. */
function readable(root: ParentNode = document.body): string {
  const parts = [document.title, root instanceof Element ? (root.textContent ?? '') : (document.body.textContent ?? '')];
  for (const el of Array.from(root.querySelectorAll('[aria-label],[title],[alt],[placeholder],[aria-description],input[value]'))) {
    for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'aria-description', 'value']) {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join('\n');
}

// ── the guard itself ──────────────────────────────────────────────────────────────────────────────────────────────────
describe('white-label guard: the rules', () => {
  it('flags provider names and provider-shaped tokens', () => {
    for (const bad of [
      'Powered by Stripe',
      'STRIPE',
      'the Payment Element',
      'clientSecret',
      'client secret',
      'publishableKey',
      'pi_3Nabc',
      'pi_x_secret_y',
      'pk_test_abc',
      'pk_live_abc',
      're_4Nf7aQ0cD2',
      '"gateway": "x"',
      'gateway_error',
    ])
      expect(violations(bad), bad).not.toEqual([]);
  });
  it('allows Cash.ew words, Cash.ew key prefixes and ordinary identifiers', () => {
    for (const ok of [
      'Authorization: Bearer sk_test_abc123',
      'sk_live_abc123',
      'invalid_api_key',
      '?api_key=',
      'ref_4Nf7aQ0cD2',
      'before_commit_hook',
      'Secure, encrypted card payment · Cash.ew',
      'processor_unavailable',
      'payments_unavailable',
    ])
      expect(violations(ok), ok).toEqual([]);
  });
});

// ── (a) typed docs data and every generated document ──────────────────────────────────────────────────────────────────
function blockStrings(b: Block, base: string): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') walk((v as (b: string) => unknown)(base));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(b);
  return out;
}
const sectionStrings = (s: DocSection, base: string) => [s.title, s.lead, ...s.blocks.flatMap((b) => blockStrings(b, base))];

describe('white-label guard: documentation data and generated documents', () => {
  const BASE = 'https://api.cashew.example';

  it('typed docs sections (titles, prose, tables, code, requests, responses) are clean', () => {
    const all = buildSections(BASE).flatMap((s) => sectionStrings(s, BASE));
    expect(all.length).toBeGreaterThan(100);
    expectClean('docs data', all.join('\n'));
  });

  it('every request-builder output is clean', () => {
    for (const [id, def] of Object.entries(BUILDERS))
      expectClean(
        `builder ${id}`,
        JSON.stringify(def, (_k, v) => (typeof v === 'function' ? undefined : v)),
      );
  });

  it('error table and test cards are clean and use the Cash.ew error codes', () => {
    expectClean('error table', JSON.stringify(ERROR_ROWS));
    expectClean('test cards', JSON.stringify(TEST_CARDS));
    const codes = ERROR_ROWS.map((e) => e.code);
    expect(codes).toContain('processor_unavailable');
    expect(codes).toContain('payments_unavailable');
    expect(codes).not.toContain('gateway_error');
    expect(codes).not.toContain('gateway_not_configured');
  });

  it('the AI kit (cashew-llm.md, any base URL) and its master prompt are clean', () => {
    expectClean('cashew-llm.md (placeholder base)', buildLlmMarkdown());
    expectClean('cashew-llm.md (browser base)', buildLlmMarkdown('http://localhost:5173'));
    expectClean('master prompt', MASTER_PROMPT);
    expectClean('llms index', buildLlmsIndex());
    expect(MASTER_PROMPT).toContain("Integrate ONLY through Cash.ew's API and hosted checkout");
  });

  it('the committed public/llms.txt and public/llms-full.txt are clean', () => {
    for (const f of ['llms.txt', 'llms-full.txt']) expectClean(`public/${f}`, readFileSync(join(process.cwd(), 'public', f), 'utf8'));
  });

  it('documents the hosted checkout instead of a processor-specific integration', () => {
    const md = buildLlmMarkdown();
    expect(md).toContain('## Hosted checkout');
    expect(md).toContain('`checkoutUrl`');
    expect(md).not.toMatch(/Hosted checkout vs/i);
    expect(md).toContain('ref_');
  });
});

// ── (b) rendered pages ────────────────────────────────────────────────────────────────────────────────────────────────
beforeEach(() => {
  localStorage.clear();
  sdk.load.mockReset().mockResolvedValue({ fake: 'sdk' });
  sdk.confirm.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('white-label guard: Documentation tab', () => {
  const openDoc = async (doc = '', live = false) => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: live ? session({}, { kycStatus: 'approved', liveEnabled: true }) : session() };
      if (url === '/api/developers/keys') return { body: { data: [] } };
      if (url === '/api/developers/webhooks') return { body: { data: [] } };
      return undefined;
    });
    renderApp(`/developers?tab=docs${doc ? `&doc=${doc}` : ''}`);
    return screen.findByRole('article', { name: 'API documentation' });
  };
  const TOPIC_IDS = buildDocTree('https://api.cashew.example').flatMap((g) => g.topics.map((t) => t.id));

  it('the navigation tree (groups, topics, sub-sections) is clean', async () => {
    const narrow = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...narrow(q), matches: /min-width/.test(q) })) as typeof window.matchMedia; // wide screen: tree + rail
    await openDoc('create-payment');
    expectClean('docs navigation', readable(screen.getByRole('navigation', { name: 'Documentation' })));
    expectClean('docs "On this page"', readable(screen.getByRole('navigation', { name: 'On this page' })));
    window.matchMedia = narrow;
  });

  it('every rendered topic (including collapsed tables, builders and code samples) is clean', async () => {
    for (const id of TOPIC_IDS) {
      const article = await openDoc(id);
      for (const d of Array.from(article.querySelectorAll('details'))) d.setAttribute('open', '');
      expectClean(`Documentation topic ${id}`, readable());
      cleanup();
    }
  });

  it('stays clean after switching the code language, and in live mode', async () => {
    const user = userEvent.setup();
    const article = await openDoc('create-payment');
    for (const tab of within(article)
      .queryAllByRole('tab', { name: /Node\.js|Python|PHP|Go/ })
      .slice(0, 8))
      await user.click(tab);
    expectClean('Documentation tab (all languages)', readable());
    cleanup();
    localStorage.setItem('cw.mode', 'live');
    await openDoc('create-payment', true);
    expectClean('Documentation tab (live mode)', readable());
  });

  it('search results are clean', async () => {
    const user = userEvent.setup();
    await openDoc();
    for (const q of ['payment', 'key', 'error', 'checkout']) {
      const box = screen.getByRole('searchbox', { name: 'Search the documentation' });
      await user.clear(box);
      await user.type(box, q);
      expectClean(`search "${q}"`, readable(await screen.findByRole('region', { name: 'Search results' })));
    }
  });

  it('the Use-with-AI download document is clean', async () => {
    const article = await openDoc('use-with-ai');
    expect(article).toBeInTheDocument();
    expectClean('Use with AI topic', readable());
    expectClean('cashew-llm.md for the current origin', buildLlmMarkdown(window.location.origin));
  });
});

describe('white-label guard: Example project', () => {
  it('every example file (as written, and as the zip would contain it) is clean and holds no real-looking key', () => {
    const BASES = [SOURCE_BASE_URL, 'https://api.cashew.example', 'http://localhost:5173'];
    for (const variant of VARIANT_IDS)
      for (const base of BASES)
        for (const f of projectFiles(base, variant)) {
          expectClean(`example file ${variant} ${f.path} (${base})`, f.content);
          // keys: only Cash.ew's own prefixes, and only obvious placeholders
          for (const m of f.content.matchAll(/sk_(?:test|live)_([A-Za-z0-9_-]{8,})/g))
            expect(m[1], `${f.path}: ${m[0]}`).toMatch(/REPLACE|^[xX]+$/);
          expect(f.content, f.path).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
        }
    for (const variant of VARIANT_IDS)
      for (const e of zipEntries('https://api.cashew.example', variant)) expectClean(`zip entry ${variant} ${e.path}`, String(e.content));
  });

  it('the rendered tab, with every file open one by one, is clean and the page has no secret', async () => {
    const user = userEvent.setup();
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/developers/keys') return { body: { data: [] } };
      if (url === '/api/developers/webhooks') return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers?tab=example');
    await screen.findByRole('heading', { level: 2, name: /Example project/ });
    for (const variant of ['card', 'wallets', 'mbway'] as const) {
      await user.click(
        within(screen.getByRole('radiogroup', { name: 'Example checkout' })).getAllByRole('radio')[VARIANT_IDS.indexOf(variant)]!,
      );
      expectClean(`Example project tab (${variant}, with the test checkout card)`, readable());
      const tree = screen.getByRole('navigation', { name: 'Project files' });
      for (const button of within(tree).getAllByRole('button')) {
        await user.click(button);
        expectClean(`Example project tab (${variant} ${button.textContent})`, readable());
      }
    }
    expect(document.body.textContent).not.toMatch(/sk_(test|live)_(?![A-Za-z0-9_-]*REPLACE)[A-Za-z0-9_-]{8,}/);
  });
});

describe('white-label guard: public documentation (/docs)', () => {
  it('both tabs, signed out, name no processor and show no secret', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/docs');
    try {
      mockApi(() => undefined);
      renderApp('/docs');
      await screen.findByRole('article', { name: 'API documentation' });
      expectClean('public documentation', readable());
      await user.click(screen.getByRole('tab', { name: 'Example project' }));
      await screen.findByRole('heading', { level: 2, name: /Example project/ });
      for (const radio of within(screen.getByRole('radiogroup', { name: 'Example checkout' })).getAllByRole('radio')) {
        await user.click(radio);
        expectClean(`public example project (${radio.textContent})`, readable());
      }
      expect(document.body.textContent).not.toMatch(/sk_(test|live)_(?![A-Za-z0-9_-]*REPLACE)[A-Za-z0-9_-]{8,}/);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});

describe('white-label guard: landing page (/welcome)', () => {
  it('names no processor, in English or in Portuguese, and holds no key or token', async () => {
    window.history.replaceState({}, '', '/welcome');
    try {
      mockApi(() => undefined);
      renderApp('/welcome');
      await screen.findByRole('heading', { level: 1 });
      await screen.findByRole('heading', { level: 2, name: 'Ready to accept your first payment?' }); // everything under the hero loads as a second chunk
      expectClean('landing page', readable());
      cleanup();
      await renderAppIn('/welcome', 'pt-BR');
      await screen.findByRole('heading', { level: 1 });
      await screen.findByRole('heading', { level: 2, name: /Pronto para receber o seu primeiro pagamento/ });
      expectClean('landing page (pt-BR)', readable());
      expect(document.body.textContent).not.toMatch(/\b(sk|pk)_(test|live)_/);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});

describe('white-label guard: hosted checkout', () => {
  const checkout = (over: Partial<CheckoutPublicDto> = {}): CheckoutPublicDto => ({
    id: 'pay_1',
    mode: 'test',
    gateway: 'stripe',
    merchantName: 'Acme Coffee',
    amount: 2500,
    currency: 'USD',
    description: 'Order #1042',
    status: 'open',
    failureCode: null,
    publishableKey: 'pk_test_abc',
    clientSecret: 'pi_x_secret_y',
    returnUrl: 'https://shop.example.com/thanks',
    expiresAt: '2099-01-01T00:00:00.000Z',
    testCards: null,
    paymentMethods: ['card'],
    mbway: null,
    mbwayTestNumbers: null,
    pix: null,
    pixTestDocuments: null,
    hasCustomerEmail: false,
    ...over,
  });
  const noForm = { clientSecret: null, publishableKey: null } as const;
  const serve = (c: CheckoutPublicDto | 'missing' | 'error') =>
    mockApi((url) => {
      if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
      if (url === '/api/checkout/pay_1') {
        if (c === 'missing') return { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } } };
        if (c === 'error') return { status: 500, body: { error: { code: 'internal_error', message: 'Oops' } } };
        return { body: c };
      }
      return undefined;
    });

  const states: Array<[string, CheckoutPublicDto | 'missing' | 'error', RegExp]> = [
    ['real card form, test mode (test cards)', checkout({ testCards: TEST_CARDS }), /Pay \$25\.00/],
    ['real card form, live mode', checkout({ mode: 'live', publishableKey: 'pk_live_abc' }), /Pay \$25\.00/],
    [
      'sandbox (simulated checkout)',
      checkout({ gateway: 'sandbox', publishableKey: 'sandbox', clientSecret: 'sbx_x_secret_sandbox' }),
      /Pay \$25\.00/,
    ],
    ['retry after a failed attempt', checkout({ status: 'failed', failureCode: 'card_declined' }), /Your last attempt failed/],
    ['paid', checkout({ status: 'succeeded', ...noForm }), /Payment received/],
    ['failed', checkout({ status: 'failed', failureCode: 'insufficient_funds', ...noForm }), /Payment failed/],
    ['closed', checkout({ ...noForm }), /This payment is closed/],
    ['expired', checkout({ expiresAt: '2020-01-01T00:00:00.000Z' }), /This payment link has expired/],
    [
      'Pix form, test mode (test documents)',
      checkout({
        currency: 'BRL',
        gateway: 'sandbox',
        publishableKey: null,
        clientSecret: null,
        paymentMethods: ['pix'],
        pixTestDocuments: PIX_TEST_DOCUMENTS.map((d) => ({ document: d.document, outcome: d.outcome, timing: d.timing })),
      }),
      /^Pay .+ with Pix$/,
    ],
    [
      'Pix form, live mode',
      checkout({ mode: 'live', currency: 'BRL', gateway: 'pix', publishableKey: null, clientSecret: null, paymentMethods: ['pix'] }),
      /^Pay .+ with Pix$/,
    ],
    [
      'Pix code waiting to be paid',
      checkout({
        currency: 'BRL',
        gateway: 'pix',
        publishableKey: null,
        clientSecret: null,
        paymentMethods: ['pix'],
        pix: {
          status: 'pending',
          amount: 2500,
          expiresAt: '2099-01-01T00:00:00.000Z',
          paidAt: null,
          refundedAt: null,
          failureCode: null,
          copyPaste: '00020126580014br.gov.bcb.pix0136abc5204000053039865802BR',
          qrImage: null,
        },
      }),
      /Pay with Pix to finish/,
    ],
    [
      'Pix code expired',
      checkout({
        currency: 'BRL',
        gateway: 'pix',
        publishableKey: null,
        clientSecret: null,
        paymentMethods: ['pix'],
        pix: {
          status: 'expired',
          amount: 2500,
          expiresAt: '2026-01-01T00:00:00.000Z',
          paidAt: null,
          refundedAt: null,
          failureCode: 'pix_expired',
          copyPaste: null,
          qrImage: null,
        },
      }),
      /The Pix code expired/,
    ],
    ['not found', 'missing', /Payment not found/],
    ['load error', 'error', /could not load this payment/],
  ];
  for (const [name, c, expected] of states)
    it(`is clean: ${name}`, async () => {
      serve(c);
      renderApp('/pay/pay_1');
      await screen.findByText(expected);
      await waitFor(() => expect(screen.queryByLabelText('Loading checkout')).not.toBeInTheDocument());
      expectClean(`checkout (${name})`, readable());
    });

  it('shows the Cash.ew-only security line and a "Test cards" panel without a provider', async () => {
    serve(checkout({ testCards: TEST_CARDS }));
    renderApp('/pay/pay_1');
    expect(await screen.findByText('Secure, encrypted card payment · Cash.ew')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Test cards' })).toBeInTheDocument();
  });

  it('is clean when the card form cannot load, and when confirming fails to reach the service', async () => {
    const user = userEvent.setup();
    sdk.load.mockRejectedValue(new Error('blocked'));
    serve(checkout({ publishableKey: 'pk_test_blocked_key' }));
    renderApp('/pay/pay_1');
    await screen.findByText('The secure payment form could not be loaded');
    expectClean('checkout (form could not load)', readable());

    cleanup();
    sdk.load.mockResolvedValue({ fake: 'sdk' });
    sdk.confirm.mockRejectedValue(new Error('network'));
    serve(checkout({ publishableKey: 'pk_test_working_key' }));
    renderApp('/pay/pay_1');
    const pay = await screen.findByRole('button', { name: 'Pay $25.00' });
    await waitFor(() => expect(pay).toBeEnabled());
    await user.click(pay);
    await screen.findByText(/could not reach the payment service/);
    expectClean('checkout (confirm failed)', readable());
  });

  it('is clean after choosing a sandbox outcome that fails', async () => {
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
      if (url === '/api/checkout/pay_1')
        return { body: checkout({ gateway: 'sandbox', publishableKey: 'sandbox', clientSecret: 'sbx_x' }) };
      if (url === '/api/checkout/pay_1/sandbox-confirm' && init.method === 'POST')
        return { status: 409, body: { error: { code: 'conflict', message: 'Already paid.' } } };
      return undefined;
    });
    renderApp('/pay/pay_1');
    await user.click(await screen.findByRole('radio', { name: /^Declined: insufficient funds/ }));
    await user.click(screen.getByRole('button', { name: 'Pay $25.00' }));
    await screen.findByText('Already paid.');
    expectClean('sandbox (error)', readable());
  });

  describe('return page', () => {
    const renderComplete = () => {
      const router = createMemoryRouter([{ path: '/pay/:id/complete', element: <CompletePage /> }], {
        initialEntries: ['/pay/pay_1/complete?redirect_status=succeeded&payment_intent=pi_123'],
      });
      return render(
        <QueryClientProvider client={makeQueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    };
    const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const serveStatus = (status: 'open' | 'succeeded' | 'failed') =>
      mockApi((url) => {
        if (url === '/api/checkout/pay_1') return { body: checkout() };
        if (url === '/api/checkout/pay_1/status')
          return {
            body: { status, failureCode: status === 'failed' ? 'card_declined' : null, returnUrl: 'https://shop.example.com/thanks' },
          };
        return undefined;
      });

    for (const status of ['succeeded', 'failed'] as const)
      it(`is clean: ${status}`, async () => {
        vi.useFakeTimers();
        serveStatus(status);
        renderComplete();
        await advance(20);
        expect(screen.getByRole('heading', { name: status === 'succeeded' ? 'Payment successful' : 'Payment failed' })).toBeInTheDocument();
        expectClean(`return page (${status})`, readable());
      });

    it('is clean: confirming and "still processing"', async () => {
      vi.useFakeTimers();
      serveStatus('open');
      renderComplete();
      await advance(10);
      expect(screen.getByText('Confirming your payment…')).toBeInTheDocument();
      expectClean('return page (confirming)', readable());
      await advance(61_000);
      expect(screen.getByRole('heading', { name: 'Your payment is still processing' })).toBeInTheDocument();
      expectClean('return page (still processing)', readable());
    });
  });
});

describe('white-label guard: dashboard payments', () => {
  const payment = (over: Partial<PaymentDto> = {}): PaymentDto => ({
    id: 'pay_1',
    mode: 'test',
    amount: 5000,
    currency: 'USD',
    fee: 175,
    net: 4825,
    status: 'succeeded',
    method: 'card',
    cardBrand: 'visa',
    description: 'Coffee',
    customerEmail: 'sam@example.com',
    failureCode: null,
    createdAt: '2026-01-02T10:00:00.000Z',
    ...over,
  });
  const sessionDto = (over: Partial<PaymentSessionDto> = {}): PaymentSessionDto => ({
    id: 'pay_1',
    object: 'payment_session',
    mode: 'test',
    amount: 2500,
    currency: 'USD',
    status: 'open',
    description: null,
    customerEmail: null,
    metadata: {},
    checkoutUrl: 'http://localhost:5173/pay/pay_1',
    expiresAt: '2099-01-01T00:00:00.000Z',
    createdAt: '2026-01-02T10:00:00.000Z',
    ...over,
  });
  const list = [
    payment(),
    payment({ id: 'pay_2', status: 'failed', failureCode: 'card_declined' }),
    payment({ id: 'pay_3', status: 'failed', failureCode: 'insufficient_funds', net: 0, fee: 0 }),
    payment({ id: 'pay_4', status: 'refunded' }),
  ];
  const serve = (live = false) =>
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: live ? session({}, { kycStatus: 'approved', liveEnabled: true }) : session() };
      if (url.startsWith('/api/payments?')) return { body: { data: list, nextCursor: null } };
      const one = /^\/api\/payments\/(pay_\d)$/.exec(url);
      if (one && init.method !== 'POST') return { body: list.find((p) => p.id === one[1]) };
      if (url === '/api/payment-sessions' && init.method === 'POST') return { status: 201, body: sessionDto() };
      return undefined;
    });

  it('the payments list is clean', async () => {
    serve();
    renderApp('/payments');
    await screen.findAllByText('Coffee');
    expectClean('Payments list', readable());
  });

  for (const id of ['pay_1', 'pay_2', 'pay_3', 'pay_4'])
    it(`the payment drawer is clean (${id})`, async () => {
      serve();
      renderApp(`/payments?payment=${id}`);
      const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
      await within(drawer).findAllByText(/\$50\.00/);
      expectClean(`Payment drawer ${id}`, readable());
    });

  it('search and filters are clean: bar, chips, date error, no-match state and the export dialog', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/payments?q=coffee&status=failed&currency=USD&method=visa&from=2026-01-01&to=2026-01-31');
    await screen.findByRole('table', { name: 'Payments' });
    await screen.findByRole('list', { name: 'Active filters' });
    expectClean('Filtered payments list', readable());
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-02-20' } });
    await screen.findByText('The start date must be on or before the end date');
    expectClean('Date range error', readable());
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await screen.findByRole('dialog', { name: 'Export payments to CSV' });
    expectClean('Export dialog', readable());
  });

  it('the "no payments match" state and the search box texts are clean', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null, total: 0, totalCapped: false } };
      return undefined;
    });
    renderApp('/payments?q=zzz');
    await screen.findByRole('heading', { name: 'No payments match your filters' });
    expectClean('No payments match', readable());
  });

  it('the refund confirmation is clean', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/payments?payment=pay_1');
    const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
    await user.click(await within(drawer).findByRole('button', { name: 'Refund payment' }));
    await screen.findByRole('dialog', { name: 'Refund this payment?' });
    expectClean('Refund confirmation', readable());
  });

  it('the Create-payment dialog (test mode, instant-simulation section expanded) is clean', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    expectClean('Create payment dialog', readable());
    await user.click(within(dialog).getByText('Add a simulated payment instantly (no checkout)'));
    expectClean('Create payment dialog (simulation expanded)', readable());
  });

  it('the "Payment link ready" result is clean', async () => {
    const user = userEvent.setup();
    serve();
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    const amount = within(dialog).getByLabelText(/Amount/);
    await user.clear(amount);
    await user.type(amount, '25');
    await user.click(within(dialog).getByRole('button', { name: 'Create payment link' }));
    const done = await screen.findByRole('dialog', { name: 'Payment link ready' });
    expect(within(done).getByRole('link', { name: 'Open checkout' })).toBeInTheDocument();
    expectClean('Payment link ready dialog', readable());
  });

  it('the Create-payment dialog in live mode is clean', async () => {
    localStorage.setItem('cw.mode', 'live');
    const user = userEvent.setup();
    serve(true);
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    await screen.findByRole('dialog', { name: 'Create payment' });
    expectClean('Create payment dialog (live)', readable());
  });
});

describe('white-label guard: KPI dashboard', () => {
  const serve = (report: unknown) =>
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/kpi?')) return { body: report };
      return undefined;
    });

  for (const [label, report] of [
    ['with data', makeReport()],
    ['empty', emptyReport()],
  ] as const)
    it(`the KPI page is clean (${label}), including its hidden tables and tooltips' text`, async () => {
      serve(report);
      renderApp('/kpi');
      await screen.findByRole('heading', { name: 'Sales over time' });
      expectClean(`KPI page (${label})`, readable());
      // customers are never named, whatever the data says
      expect(readable(document.querySelector('.kpi')!)).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    });
});

describe('white-label guard: KPI sub-tabs', () => {
  for (const topic of ['sales', 'payments', 'refunds', 'customers', 'payouts', 'fees', 'compare'] as const)
    it(`the ${topic} report is clean (with data and empty), including its hidden tables and tooltips' text`, async () => {
      for (const [label, report] of [
        ['with data', REPORT_FIXTURES[topic]()],
        ['empty', topic === 'sales' ? emptySales() : REPORT_FIXTURES[topic]()],
      ] as const) {
        cleanup();
        mockApi((url) => {
          if (url === '/api/auth/session') return { body: session() };
          if (url.startsWith(`/api/kpi/${topic}?`)) return { body: report };
          return undefined;
        });
        renderApp(`/kpi/${topic}`);
        await screen.findByRole('tabpanel');
        await waitFor(() => expect(document.querySelector('.kpi-body[aria-busy="true"]')).toBeNull());
        expectClean(`KPI ${topic} (${label})`, readable());
        expect(readable(document.querySelector('.kpi')!)).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i); // customers are never named
      }
    });
});

describe('white-label guard: withdrawals and payout wallets', () => {
  const wallet = {
    id: 'bank_1',
    network: 'tron',
    name: 'Main wallet',
    label: 'Tron (TRC20) · TXyz12…9aBc',
    status: 'approved',
    rejectionReason: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const paid = {
    id: 'po_1',
    mode: 'live',
    currency: 'EUR',
    amount: 10_000,
    status: 'paid',
    destination: wallet.label,
    network: 'tron',
    fee: 500,
    usdtAmount: 10_350,
    exchangeRate: '1.0850',
    txHash: 'ab'.repeat(32),
    createdAt: '2026-01-03T00:00:00.000Z',
    failureReason: null,
  };
  const serve = () =>
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({ mfaEnabled: true }, { kycStatus: 'approved', liveEnabled: true }) };
      if (url.startsWith('/api/balances'))
        return {
          body: {
            mode: 'live',
            settlementDays: 2,
            balances: [
              { currency: 'USD', available: 50_000, pending: 0 },
              { currency: 'EUR', available: 50_000, pending: 0 },
            ],
          },
        };
      if (url === '/api/payouts/terms')
        return {
          body: {
            feeUsd: 500,
            minUsd: 10_000,
            minEur: 10_000,
            minBrl: 10_000,
            eurUsdRatePpm: 1_085_000,
            brlUsdRatePpm: 180_000,
            rateUpdatedAt: '2026-01-01T00:00:00.000Z',
            maxWithdrawalUsd: 5_000_000,
            maxDailyUsd: 10_000_000,
            walletCooloffHours: 24,
            pausedUntil: null,
          },
        };
      if (url.startsWith('/api/payouts/readiness'))
        return {
          body: {
            mode: 'live',
            canPayout: true,
            requirements: ['identity', 'two_step', 'payout_account'].map((id) => ({ id, required: true, met: true })),
            payoutAccounts: [wallet],
          },
        };
      if (url.startsWith('/api/payouts?')) return { body: { data: [paid], nextCursor: null } };
      if (url === '/api/payout-accounts') return { body: { data: [wallet] } };
      if (url === '/api/kyc')
        return {
          body: {
            status: 'approved',
            step: 'review',
            business: null,
            details: null,
            documents: [],
            payoutAccounts: [wallet],
            review: null,
          },
        };
      return undefined;
    });

  beforeEach(() => localStorage.setItem('cw.mode', 'live'));
  afterEach(() => localStorage.clear());

  it('the withdrawals list, the withdraw dialog (EUR preview with rate) and the cancel flow are clean', async () => {
    serve();
    renderApp('/balances');
    expect(await screen.findByText('103.50 USDT', { exact: false })).toBeInTheDocument();
    expectClean('withdrawals list', readable());
    const cards = await screen.findAllByRole('article');
    await userEvent.click(within(cards[1]!).getByRole('button', { name: 'Withdraw' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw EUR in USDT' });
    await userEvent.type(within(dialog).getByLabelText(/Amount/), '100');
    await within(dialog).findByLabelText('What you will receive');
    expectClean('withdraw dialog', readable());
  });
});

describe('white-label guard: Webhooks tab', () => {
  const W = '/api/developers/webhooks';
  const hook = {
    id: 'whk_1',
    url: 'https://hooks.example.com/cashew',
    mode: 'test',
    events: ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'],
    enabled: true,
    disabledReason: null,
    consecutiveFailures: 0,
    retry: { maxAttempts: 8, delaySeconds: null },
    previousSecretExpiresAt: '2026-11-13T10:00:00.000Z',
    lastDelivery: { status: 'delivered', eventType: 'payment.succeeded', responseStatus: 200, at: '2026-11-01T10:00:01.000Z' },
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const delivery = (over: Record<string, unknown> = {}) => ({
    id: 'dlv_1',
    eventId: 'evt_aaaaaaaaaaaaaaaaaaaaaa',
    eventType: 'payment.succeeded',
    status: 'delivered',
    attempt: 1,
    maxAttempts: 8,
    nextAttemptAt: null,
    responseStatus: 200,
    durationMs: 12,
    error: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    lastAttemptAt: '2026-11-01T10:00:01.000Z',
    deliveredAt: '2026-11-01T10:00:01.000Z',
    ...over,
  });
  const secret = 'cwhs_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg';

  it('the endpoint list, deliveries (every error kind), payload viewer, secret dialogs and the create dialog are clean', async () => {
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === W && init.method === 'POST') return { status: 201, body: { webhook: hook, signingSecret: secret } };
      if (url === `${W}/whk_1/rotate-secret`)
        return { body: { webhook: hook, signingSecret: secret, previousSecretExpiresAt: hook.previousSecretExpiresAt } };
      if (/\/whk_1\/deliveries\/[^/?]+$/.test(url))
        return {
          body: {
            delivery: delivery(),
            request: {
              method: 'POST',
              url: hook.url,
              headers: { 'Content-Type': 'application/json', 'Cash.ew-Signature': 't=<timestamp>,v1=<signature>' },
              body: { id: 'evt_aaaaaaaaaaaaaaaaaaaaaa', object: 'event', type: 'payment.succeeded' },
            },
            attempts: [
              {
                id: 'att_1',
                attempt: 1,
                at: '2026-11-01T10:00:01.000Z',
                responseStatus: 200,
                durationMs: 12,
                error: null,
                response: { contentType: 'application/json', location: null, body: '{"received":true}', truncated: false },
              },
            ],
          },
        };
      if (url.startsWith(`${W}/whk_1/deliveries`))
        return {
          body: {
            data: [
              delivery(),
              delivery({
                id: 'd2',
                status: 'scheduled',
                attempt: 2,
                error: 'http_error',
                responseStatus: 500,
                nextAttemptAt: new Date(Date.now() + 60_000).toISOString(),
              }),
              ...(
                [
                  'redirect_not_followed',
                  'timeout',
                  'connection_failed',
                  'dns_failed',
                  'tls_error',
                  'blocked_address',
                  'invalid_url',
                  'payload_too_large',
                  'endpoint_disabled',
                  'internal_error',
                ] as const
              ).map((error, i) =>
                delivery({
                  id: `e${i}`,
                  status: 'failed',
                  attempt: 8,
                  error,
                  responseStatus: error === 'redirect_not_followed' ? 302 : null,
                }),
              ),
            ],
            nextCursor: null,
          },
        };
      if (url.startsWith(W))
        return {
          body: {
            data: [
              hook,
              {
                ...hook,
                id: 'whk_2',
                enabled: false,
                disabledReason: 'consecutive_failures',
                consecutiveFailures: 20,
                lastDelivery: null,
                previousSecretExpiresAt: null,
              },
            ],
          },
        };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await screen.findAllByTestId('webhook-endpoint');
    expectClean('Webhooks list', readable());

    await user.click(screen.getAllByRole('button', { name: 'Delivery log' })[0]!);
    await screen.findAllByRole('listitem');
    await waitFor(() => expect(screen.getAllByText(/TLS \/ certificate error/).length).toBeGreaterThan(0));
    expectClean('Delivery log', readable());

    await user.click(screen.getAllByRole('button', { name: 'View request and response' })[0]!);
    await screen.findByLabelText('Event payload JSON');
    expectClean('Delivery details (request and response)', readable());
    await user.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);

    await user.click(screen.getAllByRole('button', { name: /Send test event to/ })[0]!);
    await screen.findByRole('dialog', { name: 'Send a test event' });
    expectClean('Send test event dialog', readable());
    await user.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);

    await user.click(screen.getAllByRole('button', { name: /Retry settings of/ })[0]!);
    await screen.findByRole('dialog', { name: 'Retry settings' });
    expectClean('Retry settings dialog', readable());
    await user.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);

    await user.click(screen.getAllByRole('button', { name: /Roll signing secret of/ })[0]!);
    expectClean('Roll secret confirmation', readable());
    await user.click(screen.getByRole('button', { name: 'Roll secret' }));
    await screen.findByRole('dialog', { name: 'Your new signing secret' });
    expectClean('New signing secret dialog', readable());
    await user.click(screen.getByRole('button', { name: 'Done' }));

    await user.click(screen.getAllByRole('button', { name: 'Add endpoint' })[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    expectClean('Add endpoint dialog', readable());
    await user.type(within(dlg).getByLabelText('Endpoint URL'), 'https://hooks.example.com/cashew');
    await user.click(within(dlg).getByRole('button', { name: 'Add endpoint' }));
    await screen.findByRole('dialog', { name: 'Your signing secret' });
    expectClean('Signing secret dialog', readable());
  });
});
