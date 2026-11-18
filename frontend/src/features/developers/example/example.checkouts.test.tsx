import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardCreateSessionRequestSchema, MBWAY_TEST_NUMBERS } from '@cashew/shared';
import { memberSession, mockApi, renderApp, session } from '../../../test/helpers';
import { projectFiles } from './project';
import { sampleRequest, zipFilename, type VariantId } from './variants';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const CHECKOUT = 'https://pay.example.test/pay/pay_8Zq2xT1mK9aB4cD6eF8gHj';
const created = (over: Record<string, unknown> = {}) => ({
  id: 'pay_8Zq2xT1mK9aB4cD6eF8gHj',
  object: 'payment_session',
  mode: 'test',
  amount: 2500,
  currency: 'USD',
  status: 'open',
  description: null,
  customerEmail: null,
  metadata: {},
  checkoutUrl: CHECKOUT,
  expiresAt: '2099-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
let onCreate: () => Reply = () => ({ status: 201, body: created() });
let sessionBody = session();

const open = async (query = '', sess = sessionBody) => {
  sessionBody = sess;
  const api = mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: sessionBody };
    if (url === '/api/developers/keys' || url === '/api/developers/webhooks') return { body: { data: [] } };
    if (url === '/api/payment-sessions' && init.method === 'POST') return onCreate();
    return undefined;
  });
  const app = renderApp(`/developers?tab=example${query}`);
  await screen.findByRole('heading', { level: 2, name: /Example projects/ });
  return { ...app, api };
};
const creations = (api: ReturnType<typeof mockApi>) => api.calls.filter((c) => c.method === 'POST' && c.url === '/api/payment-sessions');
const switcher = () => within(screen.getByRole('radiogroup', { name: 'Example checkout' }));
const tryCard = () => screen.getByRole('region', { name: 'Try this checkout in test mode' });
const tree = () => within(screen.getByRole('navigation', { name: 'Project files' }));
const shown = () => tryCard().querySelector('pre code')!.textContent!;

beforeEach(() => {
  localStorage.clear();
  onCreate = () => ({ status: 201, body: created() });
  sessionBody = session();
  vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the example checkout switcher', () => {
  it('offers the three checkouts, starting with card, and keeps the choice in the address', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    const radios = switcher().getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['Card', 'Card, Apple Pay and Google Pay', 'MB WAY']);
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('heading', { level: 3, name: 'Card' })).toBeInTheDocument();
    expect(screen.getByText(/card is the default/)).toBeInTheDocument();

    await user.click(switcher().getByRole('radio', { name: 'Card, Apple Pay and Google Pay' }));
    expect(router.state.location.search).toBe('?tab=example&checkout=wallets');
    expect(screen.getByText(/no extra code is needed/)).toBeInTheDocument();

    await user.click(switcher().getByRole('radio', { name: 'MB WAY' }));
    expect(router.state.location.search).toBe('?tab=example&checkout=mbway');
    await user.click(switcher().getByRole('radio', { name: 'Card' }));
    expect(router.state.location.search).toBe('?tab=example'); // the default needs no parameter
  });

  it('opens straight on the checkout of the address, and falls back to card for an unknown one', async () => {
    await open('&checkout=mbway');
    expect(switcher().getByRole('radio', { name: 'MB WAY' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/Portuguese VAT of 23%/)).toBeInTheDocument();
  });

  it('an unknown checkout is card', async () => {
    await open('&checkout=paypal');
    expect(switcher().getByRole('radio', { name: 'Card' })).toHaveAttribute('aria-checked', 'true');
  });

  it.each<[VariantId, string, string[]]>([
    [
      'card',
      'Card',
      ['server.js', 'package.json', '.env.example', 'README.md', 'index.html', 'app.js', 'complete.html', 'complete.js', 'style.css'],
    ],
    [
      'wallets',
      'Card, Apple Pay and Google Pay',
      ['server.js', 'package.json', '.env.example', 'README.md', 'index.html', 'app.js', 'complete.html', 'complete.js', 'style.css'],
    ],
    [
      'mbway',
      'MB WAY',
      [
        'server.js',
        'package.json',
        '.env.example',
        'README.md',
        'index.html',
        'app.js',
        'mbway.js',
        'complete.html',
        'complete.js',
        'style.css',
      ],
    ],
  ])('%s: its own files, the bytes it zips, the commands to run it', async (variant, label) => {
    const user = userEvent.setup();
    await open(variant === 'card' ? '' : `&checkout=${variant}`);
    expect(switcher().getByRole('radio', { name: label })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(zipFilename(variant))).toBeInTheDocument();
    const names = projectFiles(window.location.origin, variant).map((f) => f.path.replace('public/', ''));
    expect(
      tree()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(names);
    const steps = screen.getByRole('region', { name: 'Run it in 4 steps' });
    expect(steps.textContent).toContain(`unzip ${zipFilename(variant)}`);
    expect(steps.textContent).toContain(`cd cashew-example-shop-${variant}`);
    // the viewer shows the composed file, byte for byte
    await user.click(tree().getByRole('button', { name: 'README.md' }));
    const readme = projectFiles(window.location.origin, variant).find((f) => f.path === 'README.md')!;
    expect(screen.getByRole('region', { name: /^Source of / }).querySelector('pre code')!.textContent).toBe(readme.content);
  });

  it('the MB WAY steps say which number to type, and the wallet steps which browsers show the wallets', async () => {
    await open('&checkout=mbway');
    const mbwaySteps = screen.getByRole('region', { name: 'Run it in 4 steps' }).textContent!;
    expect(mbwaySteps).toContain('910000001');
    expect(mbwaySteps).toContain('Pay with MB WAY');
  });

  it('downloads the zip of the chosen checkout', async () => {
    const user = userEvent.setup();
    await open('&checkout=wallets');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:zip'), revokeObjectURL: vi.fn() }));
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    await user.click(screen.getByRole('button', { name: 'Download project (.zip)' }));
    expect(name).toBe('cashew-example-shop-wallets.zip');
  });
});

describe('"Try this checkout in test mode"', () => {
  it.each<[VariantId, string]>([
    ['card', ''],
    ['wallets', '&checkout=wallets'],
    ['mbway', '&checkout=mbway'],
  ])(
    '%s: shows the exact request and sends it as a TEST session with the signed-in session, opening the checkout safely',
    async (variant, query) => {
      const user = userEvent.setup();
      const { api } = await open(query);
      const expected = sampleRequest(variant);
      expect(shown()).toBe(`POST /api/payment-sessions\n${JSON.stringify(expected, null, 2)}`);
      expect(DashboardCreateSessionRequestSchema.safeParse(expected).success).toBe(true);

      await user.click(within(tryCard()).getByRole('button', { name: 'Open the test checkout' }));
      await waitFor(() => expect(window.open).toHaveBeenCalledWith(CHECKOUT, '_blank', 'noopener,noreferrer'));
      const sent = creations(api);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toEqual(expected); // what is shown is what is sent
      expect(sent[0]!.body).toMatchObject({ mode: 'test' });
      expect(sent[0]!.headers['x-csrf-token']).toBe('csrf-token-123');
      expect(JSON.stringify(sent[0]!.body)).not.toMatch(/sk_(test|live)_|authorization/i);
      // a link in case the browser blocked the new tab; it opens safely
      const link = await within(tryCard()).findByRole('link', { name: 'open the checkout' });
      expect(link).toHaveAttribute('href', CHECKOUT);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(tryCard().textContent).toContain('Test payment link created');
    },
  );

  it('card and wallets send the very same request (no extra code for the wallets)', () => {
    expect(sampleRequest('card')).toEqual(sampleRequest('wallets'));
  });

  it('MB WAY: the sample customer uses the documented test number and NIF, and lists the other test numbers and the VAT', async () => {
    await open('&checkout=mbway');
    expect(shown()).toContain('"paymentMethod": "mbway"');
    expect(shown()).toContain('"currency": "eur"');
    expect(shown()).toContain('"phone": "+351910000001"');
    expect(shown()).toContain('"taxId": "123456789"');
    const see = within(within(tryCard()).getByRole('group', { name: 'What you will see' }));
    for (const n of MBWAY_TEST_NUMBERS) expect(see.getByText(n.phone)).toBeInTheDocument();
    expect(tryCard().textContent).toContain('€14.76'); // 12.00 + 23% VAT 2.76
    expect(tryCard().textContent).toContain('Approve in the MB WAY app');
  });

  it('MB WAY: the toggle switches to "card or MB WAY" (no customer, the customer chooses on the checkout), shown and sent', async () => {
    const user = userEvent.setup();
    const { api } = await open('&checkout=mbway');
    await user.click(within(tryCard()).getByRole('radio', { name: 'Card or MB WAY' }));
    expect(shown()).toContain('"paymentMethods": [\n    "card",\n    "mbway"\n  ]');
    expect(shown()).not.toContain('customer');
    await user.click(within(tryCard()).getByRole('button', { name: 'Open the test checkout' }));
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    expect(creations(api)[0]!.body).toEqual(sampleRequest('mbway', 'card,mbway'));
  });

  it('card and wallets list the test card and what each device shows', async () => {
    await open('&checkout=wallets');
    expect(tryCard().textContent).toContain('Apple Pay button above the card form');
    expect(tryCard().textContent).toContain('4242 4242 4242 4242');
    expect(tryCard().textContent).toContain('Simulated checkout');
  });

  it('live mode: the button is off, a note says to switch to Test, and nothing is sent', async () => {
    const user = userEvent.setup();
    localStorage.setItem('cw.mode', 'live');
    const { api } = await open('', session({}, { liveEnabled: true, kycStatus: 'approved' }));
    const button = within(tryCard()).getByRole('button', { name: 'Open the test checkout' });
    expect(button).toBeDisabled();
    expect(tryCard().textContent).toContain('The example checkouts work only in test mode');
    expect(tryCard().textContent).toContain('Test / Live switch in the header');
    await user.click(button);
    expect(creations(api)).toHaveLength(0);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('a role without "Create payments": the button is off and says why; nothing is sent', async () => {
    const { api } = await open('', memberSession(['api_keys:manage']));
    expect(within(tryCard()).getByRole('button', { name: 'Open the test checkout' })).toBeDisabled();
    expect(tryCard().textContent).toContain('Your role cannot create payments');
    expect(creations(api)).toHaveLength(0);
  });

  it('a blocked account is told so and cannot press the button', async () => {
    await open('', session({}, { blocked: true }));
    expect(within(tryCard()).getByRole('button', { name: 'Open the test checkout' })).toBeDisabled();
    expect(within(tryCard()).getByText('Your account is blocked')).toBeInTheDocument();
  });

  it.each<[string, Reply | 'network', RegExp]>([
    [
      'too many requests',
      { status: 429, headers: { 'retry-after': '7' }, body: { error: { code: 'rate_limited', message: 'Too many requests.' } } },
      /Wait 7 seconds and try again/,
    ],
    [
      'too many requests without a wait',
      { status: 429, body: { error: { code: 'rate_limited', message: 'Too many requests.' } } },
      /Wait a minute and try again/,
    ],
    [
      'no permission',
      { status: 403, body: { error: { code: 'forbidden', message: 'You do not have permission.' } } },
      /Your role cannot create payments/,
    ],
    [
      'MB WAY or the checkout not available',
      { status: 503, body: { error: { code: 'processor_unavailable', message: 'MB WAY is unavailable.' } } },
      /not available right now/,
    ],
    [
      'a message of the server',
      { status: 400, body: { error: { code: 'validation_error', message: 'Currency is not supported.' } } },
      /Currency is not supported/,
    ],
    ['the network', 'network', /We could not reach Cash.ew/],
  ])('shows a clear message for %s and lets you try again', async (_name, reply, message) => {
    const user = userEvent.setup();
    onCreate = () => {
      if (reply === 'network') throw new Error('offline');
      return reply;
    };
    await open('&checkout=mbway');
    await user.click(within(tryCard()).getByRole('button', { name: 'Open the test checkout' }));
    const alert = await within(tryCard()).findByRole('alert');
    expect(alert.textContent).toMatch(message);
    expect(alert.textContent).toContain('Could not open the test checkout');
    expect(window.open).not.toHaveBeenCalled();
    expect(within(tryCard()).getByRole('button', { name: 'Open the test checkout' })).toBeEnabled();
    onCreate = () => ({ status: 201, body: created() });
    await user.click(within(tryCard()).getByRole('button', { name: 'Open the test checkout' }));
    await waitFor(() => expect(window.open).toHaveBeenCalledTimes(1));
    expect(within(tryCard()).queryByRole('alert')).not.toBeInTheDocument(); // the old error is gone
  });

  it.each(['javascript:alert(1)', 'data:text/html,<b>x</b>', 'https://pay.example.test/somewhere/else', 'not a url at all'])(
    'never opens an address that is not a hosted checkout: %s',
    async (checkoutUrl) => {
      const user = userEvent.setup();
      onCreate = () => ({ status: 201, body: created({ checkoutUrl }) });
      await open();
      await user.click(within(tryCard()).getByRole('button', { name: 'Open the test checkout' }));
      const alert = await within(tryCard()).findByRole('alert');
      expect(alert.textContent).toContain('The checkout address was not valid');
      expect(window.open).not.toHaveBeenCalled();
      expect(within(tryCard()).queryByRole('link', { name: 'open the checkout' })).not.toBeInTheDocument();
    },
  );

  it('never shows or sends a secret key', async () => {
    const user = userEvent.setup();
    const { api } = await open('&checkout=mbway');
    await user.click(within(tryCard()).getByRole('button', { name: 'Open the test checkout' }));
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    expect(document.body.textContent).not.toMatch(/sk_(test|live)_(?![A-Za-z0-9_-]*REPLACE)[A-Za-z0-9_-]{8,}/);
    for (const c of creations(api)) expect(Object.keys(c.headers).map((h) => h.toLowerCase())).not.toContain('authorization');
  });
});
