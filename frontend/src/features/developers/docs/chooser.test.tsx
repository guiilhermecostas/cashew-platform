import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, renderAppIn, session } from '../../../test/helpers';

vi.setConfig({ testTimeout: 120_000 });
configure({ asyncUtilTimeout: 40_000 });

const api = () =>
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url === '/api/developers/keys') return { body: { data: [] } };
    if (url === '/api/developers/webhooks') return { body: { data: [] } };
    return undefined;
  });

/** jsdom has no layout: answer `(min-width: Npx)` queries as if the window were 1400 pixels wide (the navigation and the code panel are visible). */
function wideScreen() {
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
  wideScreen();
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  window.history.replaceState({}, '', '/');
});

const open = async () => {
  api();
  const app = renderApp('/developers?tab=docs&doc=accept');
  const article = await screen.findByRole('article', { name: 'API documentation' });
  return { ...app, article };
};
const result = () => screen.getByRole('region', { name: 'What to send' });

describe('"What do you want to accept?"', () => {
  it('is the second topic of Get started and asks where the customers are first', async () => {
    const { article } = await open();
    expect(within(article).getByRole('heading', { level: 2, name: 'What do you want to accept?' })).toBeInTheDocument();
    expect(within(article).getByRole('group', { name: '1. Where are your customers?' })).toBeInTheDocument();
    expect(within(article).queryByRole('group', { name: '2. How do they pay?' })).not.toBeInTheDocument();
    expect(result()).toHaveTextContent('Choose where your customers are.');
    expect(
      within(screen.getByRole('navigation', { name: 'Documentation' })).getByRole('link', { name: 'What do you want to accept?' }),
    ).toHaveAttribute('href', '/developers?tab=docs&doc=accept');
  });

  it('Brazil leads straight to Pix: the exact request, the rules and the guide', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    await user.click(screen.getByRole('radio', { name: /Brazil/ }));
    // one way to pay in Brazil: no second question, the answer is shown
    expect(result()).toHaveTextContent('Pix');
    const text = result().textContent ?? '';
    for (const word of [
      'brl',
      'paymentMethod',
      'pix',
      'CPF',
      'pix_currency_must_be_brl',
      'brl_requires_pix',
      'payment.refunded',
      'the whole amount only',
    ])
      expect(text, word).toContain(word);
    expect(result().querySelector('pre code')!.textContent).toContain('"currency": "brl"');
    expect(result().querySelector('pre code')!.textContent).toContain('"paymentMethod": "pix"');
    await user.click(within(result()).getByRole('link', { name: 'Open the Pix guide' }));
    expect(router.state.location.search).toBe('?tab=docs&doc=pix');
    expect(await screen.findByRole('heading', { level: 2, name: 'Pix (Brazil)' })).toBeInTheDocument();
  });

  it('Portugal asks how they pay (cards or MB WAY) and answers each one', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('radio', { name: /Portugal/ }));
    const how = screen.getByRole('group', { name: '2. How do they pay?' });
    expect(
      within(how)
        .getAllByRole('radio')
        .map((r) => r.closest('label')!.textContent),
    ).toEqual([expect.stringContaining('Cards, Apple Pay and Google Pay'), expect.stringContaining('MB WAY')]);
    expect(result()).toHaveTextContent('Choose how your customers pay.');
    await user.click(within(how).getByRole('radio', { name: /MB WAY/ }));
    expect(result()).toHaveTextContent('mbway_currency_must_be_eur');
    expect(result().querySelector('pre code')!.textContent).toContain('"paymentMethod": "mbway"');
    await user.click(within(how).getByRole('radio', { name: /Cards/ }));
    expect(result()).toHaveTextContent('Cards work in USD and EUR');
    expect(result()).not.toHaveTextContent('mbway_currency_must_be_eur');
  });

  it('changing the region clears the way to pay that was chosen for the other one', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('radio', { name: /Portugal/ }));
    await user.click(screen.getByRole('radio', { name: /MB WAY/ }));
    await user.click(screen.getByRole('radio', { name: /Anywhere in the world/ }));
    // anywhere has one way to pay (cards): shown at once, MB WAY is gone
    expect(result()).toHaveTextContent('Cards work in USD and EUR');
    expect(screen.queryByRole('radio', { name: /MB WAY/ })).not.toBeInTheDocument();
  });

  it('is answered in Portuguese, with the API terms untouched', async () => {
    const user = userEvent.setup();
    api();
    await renderAppIn('/developers?tab=docs&doc=accept', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 2, name: 'O que você quer aceitar?' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Brasil/ }));
    const box = screen.getByRole('region', { name: 'O que enviar' });
    expect(box).toHaveTextContent('Somente brl');
    expect(box.querySelector('pre code')!.textContent).toContain('"paymentMethod": "pix"');
    expect(within(box).getByRole('link', { name: 'Abrir o guia do Pix' })).toHaveAttribute('href', '/developers?tab=docs&doc=pix');
  });
});

describe('the public documentation (/docs, no account)', () => {
  it('has the chooser and the Pix guide, makes no API call, and every link stays on the public page', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/docs?doc=accept'); // what the address bar says: the session probe is skipped there
    const apiCalls = mockApi(() => undefined);
    const { router } = renderApp('/docs?doc=accept');
    await screen.findByRole('article', { name: 'API documentation' });
    await user.click(screen.getByRole('radio', { name: /Brazil/ }));
    const guide = within(result()).getByRole('link', { name: 'Open the Pix guide' });
    expect(guide).toHaveAttribute('href', '/docs?doc=pix');
    await user.click(guide);
    expect(router.state.location.pathname + router.state.location.search).toBe('/docs?doc=pix');
    expect(await screen.findByRole('heading', { level: 2, name: 'Pix (Brazil)' })).toBeInTheDocument();
    // the guide's own links (to the other guides) are public too, and the search finds Pix by its country
    expect(document.querySelector('a[href^="/developers"]')).toBeNull();
    await user.type(screen.getByRole('searchbox', { name: 'Search the documentation' }), 'brazil');
    const results = await screen.findByRole('region', { name: 'Search results' });
    expect(
      within(results)
        .getByRole('link', { name: /Pix \(Brazil\)/ })
        .getAttribute('href'),
    ).toMatch(/^\/docs\?doc=pix(#[a-z0-9-]+)?$/); // it may name the part of the guide that matched
    expect(apiCalls.calls).toEqual([]);
  });
});
