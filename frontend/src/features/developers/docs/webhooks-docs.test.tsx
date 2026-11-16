import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_VECTORS } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../../test/helpers';
import { computeV1 } from './SignatureCalculator';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const open = async (doc: string) => {
  mockApi((url) =>
    url === '/api/auth/session' ? { body: session() } : url.startsWith('/api/developers') ? { body: { data: [] } } : undefined,
  );
  const app = renderApp(`/developers?tab=docs&doc=${doc}`);
  const article = await screen.findByRole('article', { name: 'API documentation' });
  return { ...app, article };
};

/** jsdom has no layout: answer `(min-width: Npx)` queries as if the window were 1400 px wide (the left tree is shown from 1000 px). */
function wideViewport() {
  window.matchMedia = ((q: string) => {
    const min = /min-width:\s*(\d+)px/.exec(q);
    return {
      matches: min ? 1400 >= Number(min[1]) : false,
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

beforeEach(() => {
  wideViewport();
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});

describe('Webhooks documentation (rendered)', () => {
  it('has a top-level "Webhooks" group in the tree with all eleven topics as links', async () => {
    await open('webhooks-overview');
    const nav = within(screen.getByRole('navigation', { name: 'Documentation' }));
    expect(nav.getByText('Webhooks')).toBeInTheDocument();
    for (const title of [
      'Webhooks overview',
      'Set up an endpoint',
      'Events',
      'Event object & payloads',
      'Request headers',
      'Verify signatures (HMAC-SHA256)',
      'Delivery, retries & failures',
      'Handle events safely',
      'Test your endpoint',
      'Troubleshooting',
      'Security best practices',
    ])
      expect(nav.getByRole('link', { name: title }), title).toBeInTheDocument();
    expect(nav.getByRole('link', { name: 'Webhooks overview' })).toHaveAttribute('href', '/developers?tab=docs&doc=webhooks-overview');
    expect(screen.getByRole('heading', { level: 2, name: 'Webhooks overview' })).toBeInTheDocument();
  });

  it('every event type has its own example payload in the code panel, and the page offers copy buttons', async () => {
    const user = userEvent.setup();
    const { article } = await open('webhooks-payloads');
    for (const type of WEBHOOK_EVENT_TYPES)
      expect(within(article).getByRole('heading', { level: 3, name: type }), type).toBeInTheDocument();
    expect(within(article).getAllByRole('button', { name: /^Copy/ }).length).toBeGreaterThanOrEqual(6);
    // the panel shows one payload at a time: pick each one, and it is exactly that event
    const panel = within(screen.getByRole('complementary', { name: 'Code examples' }));
    const choose = panel.getByRole('combobox', { name: 'Response example' });
    for (const type of WEBHOOK_EVENT_TYPES) {
      await user.selectOptions(choose, type);
      expect(article.querySelector('.dcp-code')!.textContent, type).toContain(`"type": "${type}"`);
    }
    await user.selectOptions(choose, 'payment.refunded');
    expect(article.textContent).toContain('"fullyRefunded": false');
    expect(article.textContent).not.toMatch(/whsec_|stripe/i);
  });

  it('verification code comes in Node.js, Python, PHP and Go (no cURL tab) and shows the vectors', async () => {
    const user = userEvent.setup();
    const { article } = await open('webhooks-verify');
    // the panel lists the pseudo-code first; the working code is one choice away and has its own language tabs
    const panel = within(screen.getByRole('complementary', { name: 'Code examples' }));
    await user.selectOptions(panel.getByRole('combobox', { name: 'Request example' }), 'Verify a Cash.ew webhook');
    const tabs = panel.getByRole('tablist', { name: 'Verify a Cash.ew webhook: language' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Node.js', 'Python', 'PHP', 'Go']);
    await user.click(within(tabs).getByRole('tab', { name: 'Go' }));
    expect(article.textContent).toContain('hmac.Equal');
    await user.click(within(tabs).getByRole('tab', { name: 'PHP' }));
    expect(article.textContent).toContain('hash_equals');
    for (const x of WEBHOOK_TEST_VECTORS) expect(article.textContent).toContain(x.signature);
    expect(within(article).getByText('Do not paste a live signing secret here')).toBeInTheDocument();
  });

  it('the Signature calculator computes the documented value in the browser, matches a pasted header and flags a tampered body', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.fn();
    const { article } = await open('webhooks-verify');
    vi.stubGlobal('fetch', fetchSpy); // from here on any network call from the calculator would show up
    const v = WEBHOOK_TEST_VECTORS[1];
    await user.click(within(article).getByRole('button', { name: 'Fill with a test vector' }));
    await waitFor(() => expect(article.textContent).toContain(v.signature));
    // the value equals what the real algorithm gives (Web Crypto here, the API's signer in its own tests)
    expect(await computeV1(v.secret, String(v.timestamp), v.body)).toBe(v.signature);
    await user.type(within(article).getByLabelText(/Signature header you received/), `t=${v.timestamp},v1=${v.signature}`);
    expect(await within(article).findByText('The header matches this secret and body')).toBeInTheDocument();
    const body = within(article).getByLabelText('Raw request body');
    await user.type(body, ' ');
    expect(await within(article).findByText('The header does not match')).toBeInTheDocument();
    // Runs entirely in the browser: the page chrome may still poll its own endpoints (notifications, summaries) under load, but nothing the calculator
    // handles (secret, body, header) is ever sent anywhere.
    const sent = JSON.stringify(fetchSpy.mock.calls);
    expect(sent).not.toContain(v.secret);
    expect(sent).not.toContain(v.signature);
    expect(within(article).getByLabelText('Signing secret')).toHaveAttribute('type', 'password');
  });

  it('explains retries and automatic disabling with the real numbers', async () => {
    const { article } = await open('webhooks-delivery');
    expect(within(article).getByRole('table', { name: 'Attempts' })).toBeInTheDocument();
    expect(article.textContent).toContain('never followed');
    expect(article.textContent).toContain('20 deliveries in a row');
  });

  it('troubleshooting names the common signature mistakes', async () => {
    const { article } = await open('webhooks-troubleshooting');
    expect(article.textContent).toContain('raw bytes');
    expect(within(article).getByRole('table', { name: 'Signature problems' })).toBeInTheDocument();
  });
});
