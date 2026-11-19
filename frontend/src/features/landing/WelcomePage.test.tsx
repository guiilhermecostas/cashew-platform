import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_PATHS } from '@cashew/shared';
import { mockApi, renderApp, renderAppIn } from '../../test/helpers';
import { CURL_SNIPPET, NODE_SNIPPET } from './snippets';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The landing page: no account, no session, no API call. Every fetch goes through a table that answers NOTHING: any call shows in `calls`. */
const open = async (language?: 'pt-BR') => {
  window.history.replaceState({}, '', '/welcome'); // what the address bar says: the session probe is skipped there
  const api = mockApi(() => undefined);
  const app = language ? await renderAppIn('/welcome', language) : renderApp('/welcome');
  await screen.findByRole('heading', { level: 1 });
  // the sections under the showpiece are a second chunk: wait for the last one
  await screen.findByRole('heading', {
    level: 2,
    name: language ? 'Experimente um pagamento no modo de teste' : 'Try a payment in test mode',
  });
  return { ...app, api };
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  window.history.replaceState({}, '', '/');
  document.head.querySelectorAll('link[rel="canonical"]').forEach((l) => l.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/welcome', () => {
  it('has the landmarks, one h1, ordered headings and a skip link', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Accept card and MB WAY payments with one integration');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'A payment, from the API call to the hosted checkout',
      'From one API call to a confirmed payment',
      'Everything behind a payment, in one place',
      'Start with one request',
      'Try a payment in test mode',
    ]);
    // every h3 sits under an h2 (no level is skipped)
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
    levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
  });

  it('lists the steps in order and only the features the platform has', async () => {
    await open();
    const how = screen.getByRole('region', { name: 'From one API call to a confirmed payment' });
    expect(
      within(how)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Create a payment', 'Send the customer to the checkout', 'Read the verified result', 'Follow the money']);
    const what = screen.getByRole('region', { name: 'Everything behind a payment, in one place' });
    expect(
      within(what)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([
      'Hosted checkout',
      'Signed webhooks',
      'MB WAY',
      'Test mode',
      'Payouts in USDT',
      'Team access by role',
      'Identity verification',
      'Audit trail',
    ]);
  });

  it('points every call to action at the right page (plain links: the next page starts the app)', async () => {
    await open();
    const href = (name: string | RegExp, within_: HTMLElement = document.body) =>
      within(within_)
        .getAllByRole('link', { name })
        .map((a) => a.getAttribute('href'));
    const header = screen.getByRole('banner');
    expect(href('Documentation', header)).toEqual(['/docs']);
    expect(href('Sign in', header)).toEqual(['/login']);
    expect(href('Create account', header)).toEqual(['/signup']);
    expect(within(header).getByRole('link', { name: 'Cash.ew home' })).toHaveAttribute('href', '/welcome');
    const main = screen.getByRole('main');
    expect(href('Create account', main)).toEqual(['/signup', '/signup']); // the hero and the closing band
    expect(href('Read the documentation', main)).toEqual(['/docs', '/docs']); // the hero and "For developers"

    expect(href('Sign in', main)).toEqual(['/login']);
    expect(href('Open the example project', main)).toEqual(['/docs?tab=example']);
    const footer = screen.getByRole('contentinfo');
    expect(href('Terms of Service', footer)).toEqual([LEGAL_PATHS.terms]);
    expect(href('Privacy Policy', footer)).toEqual([LEGAL_PATHS.privacy]);
    expect(href('Documentation', footer)).toEqual(['/docs']);
    expect(href('Example project', footer)).toEqual(['/docs?tab=example']);
    expect(href('Sign in', footer)).toEqual(['/login']);
    expect(href('Create account', footer)).toEqual(['/signup']);
    expect(footer).toHaveTextContent(`© ${new Date().getFullYear()} Cash.ew`);
  });

  it('shows no price, statistic or customer claim', async () => {
    await open();
    // the mock checkout is an illustration with an example amount, and the code windows are code: neither is a price list
    const page = document.body.cloneNode(true) as HTMLElement;
    page.querySelectorAll('.lp-checkout, pre, .lp-url').forEach((el) => el.remove());
    const text = page.textContent ?? '';
    expect(text).not.toMatch(/[$€]\s?\d|\d\s?%|\bcertified\b|\bPCI\b|bank-grade|\bAI\b|trusted by|uptime/i);
  });

  it('makes NO API call at all: no session probe, nothing', async () => {
    const { api } = await open();
    expect(api.calls).toEqual([]);
    expect(api.fn).not.toHaveBeenCalled();
  });

  it('hides the animated background from assistive technology and is fine without WebGL2', async () => {
    await open();
    const canvas = document.querySelector('.landing-bg canvas');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(document.querySelector('.landing-bg')?.getAttribute('data-gl')).toBeNull(); // the CSS fallback is what shows
    // the only image of the page (for assistive technology) is the labelled illustration of the checkout: no decorative pictures
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/^Illustration of the hosted checkout/),
    ]);
  });

  it('sets the title, the description and the canonical address, and puts the shell back when it leaves', async () => {
    const meta = document.createElement('meta');
    meta.name = 'description';
    meta.content = 'shell description';
    document.head.appendChild(meta);
    document.title = 'shell title';
    const { router, unmount } = await open();
    expect(document.title).toBe('Cash.ew · Accept card and MB WAY payments');
    expect(meta.getAttribute('content')).toMatch(/^Accept card payments, with Apple Pay and Google Pay, and MB WAY/);
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', `${window.location.origin}/welcome`);
    await act(() => router.navigate('/terms'));
    await waitFor(() => expect(document.title).toBe('shell title'));
    expect(meta.getAttribute('content')).toBe('shell description');
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    unmount();
    meta.remove();
  });

  it('switches language without leaving the page, and the title follows', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Language' })[0] as HTMLElement, 'pt-BR');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Receba pagamentos com cartão e MB WAY com uma única integração' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Cash.ew · Receba pagamentos com cartão e MB WAY')); // the title is set by an effect, a moment after the text
    expect(router.state.location.pathname).toBe('/welcome');
    expect(api.calls).toEqual([]);
  });

  it('is translated: header, hero, sections, footer', async () => {
    await open('pt-BR');
    expect(screen.getAllByRole('link', { name: 'Criar conta' }).length).toBeGreaterThan(2);
    expect(screen.getAllByRole('link', { name: 'Entrar' })[0]).toHaveAttribute('href', '/login');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Um pagamento, da chamada à API ao checkout hospedado',
      'De uma chamada à API a um pagamento confirmado',
      'Tudo o que há por trás de um pagamento, em um só lugar',
      'Comece com uma requisição',
      'Experimente um pagamento no modo de teste',
    ]);
    expect(screen.getByText('Ilustração')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir o projeto de exemplo' })).toHaveAttribute('href', '/docs?tab=example');
    expect(screen.getByRole('navigation', { name: 'Rodapé' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Termos de Serviço' })).toHaveAttribute('href', LEGAL_PATHS.terms);
    expect(screen.queryByText('How it works')).not.toBeInTheDocument();
  });

  it('everything is visible without IntersectionObserver (jsdom has none): nothing is hidden for a later entrance', async () => {
    await open();
    expect(document.querySelectorAll('[data-reveal-state]')).toHaveLength(0);
  });
});

describe('/welcome showpiece', () => {
  it('shows the real request and its answer, next to a labelled illustration of the checkout', async () => {
    await open();
    const show = screen.getByRole('region', { name: 'A payment, from the API call to the hosted checkout' });
    const request = within(show).getByRole('group', { name: 'Request that creates a payment session' });
    expect(request.textContent).toContain('POST /v1/payment-sessions');
    for (const field of ['"amount": 1999', '"currency": "eur"', '"description": "Order #1043"', '"metadata"'])
      expect(request.textContent).toContain(field);
    const response = within(show).getByRole('group', { name: 'Response with the address of the hosted checkout' });
    expect(response.textContent).toContain('"checkoutUrl": "https://api.example.com/pay/');
    expect(show).toHaveTextContent('Illustration');
    const mock = within(show).getByRole('img', { name: /Example Shop.*€19\.99.*Card, Apple Pay, Google Pay or MB WAY/ });
    for (const text of ['Example Shop', '€19.99', 'Card', 'Apple Pay', 'Google Pay', 'MB WAY', 'Pay €19.99'])
      expect(mock.textContent).toContain(text);
    // nothing in the mock can be focused or pressed: it must not look like a form that works
    expect(mock.querySelectorAll('a, button, input, select, textarea, [tabindex]')).toHaveLength(0);
  });

  it('colours the code with plain spans of text, and the text is untouched', async () => {
    await open();
    const request = screen.getByRole('group', { name: 'Request that creates a payment session' });
    expect(request.querySelector('.tk-str')).toHaveTextContent('"eur"');
    expect(request.querySelector('.tk-key')).toHaveTextContent('"amount"');
    expect(request.querySelector('script, style, img')).toBeNull();
  });
});

describe('/welcome developer tabs', () => {
  const tabs = () => screen.getAllByRole('tab');
  const panel = () => screen.getByRole('tabpanel');

  it('is an accessible tab set: roles, one tab in the tab order, panel wired to its tab', async () => {
    await open();
    expect(screen.getByRole('tablist', { name: 'Language of the example' })).toBeInTheDocument();
    expect(tabs().map((t) => t.textContent)).toEqual(['cURL', 'Node.js']);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1]);
    expect(panel()).toHaveAttribute('aria-labelledby', tabs()[0]?.id);
    expect(tabs()[0]).toHaveAttribute('aria-controls', panel().id);
    expect(panel()).toHaveTextContent('curl -X POST "https://api.example.com/v1/payment-sessions"');
    // the other panel exists but is hidden, so it is neither read nor tabbed to
    expect(document.querySelectorAll('[role="tabpanel"][hidden]')).toHaveLength(1);
  });

  it('moves with the arrow keys, Home and End (selection follows focus) and wraps around', async () => {
    const user = userEvent.setup();
    await open();
    tabs()[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(tabs()[1]).toHaveFocus();
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    expect(panel()).toHaveTextContent("const res = await fetch('https://api.example.com/v1/payment-sessions'");
    await user.keyboard('{ArrowRight}');
    expect(tabs()[0]).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(tabs()[1]).toHaveFocus();
    await user.keyboard('{Home}');
    expect(tabs()[0]).toHaveFocus();
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0]);
  });

  it('selects with a click, and Copy puts the code of the selected tab on the clipboard', async () => {
    const user = userEvent.setup();
    await open();
    const copy = screen.getByRole('button', { name: 'Copy code' });
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe(CURL_SNIPPET);
    await user.click(tabs()[1] as HTMLElement);
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await navigator.clipboard.readText()).toBe(NODE_SNIPPET);
    expect(screen.getByRole('status')).toHaveTextContent('Copied to clipboard');
  });
});
