import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_PATHS } from '@cashew/shared';
import { mockApi, renderApp } from '../../test/helpers';
import { docHref, PUBLIC_DOCS_PATH, publicLinkTo } from './docs/context';
import { projectFiles } from './example/project';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/**
 * The public documentation (/docs): no account, no session, no API call. Every fetch goes through this spy-table, which answers NOTHING: an
 * `/api/*` call would be an "Unhandled fetch" and show in `calls`. (Lazy JS chunks are loaded by the bundler, not by fetch.)
 */
const noApi = () => mockApi(() => undefined);
const goPublic = (search = '') => window.history.replaceState({}, '', `/docs${search}`); // what the address bar says: the session probe is skipped there

const open = async (search = '') => {
  goPublic(search);
  const api = noApi();
  const app = renderApp(`/docs${search}`);
  await screen.findByRole('article', { name: 'API documentation' });
  return { ...app, api };
};
const here = (router: { state: { location: { pathname: string; search: string; hash: string } } }) => {
  const l = router.state.location;
  return `${l.pathname}${l.search}${l.hash}`;
};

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

beforeEach(() => {
  viewport(1400);
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the placement of the documentation', () => {
  it('builds the address for the dashboard and for the public page', () => {
    expect(docHref('errors')).toBe('/developers?tab=docs&doc=errors');
    expect(docHref('errors', 'codes')).toBe('/developers?tab=docs&doc=errors#codes');
    expect(docHref('errors', undefined, 'app')).toBe('/developers?tab=docs&doc=errors');
    expect(docHref('errors', undefined, 'public')).toBe('/docs?doc=errors');
    expect(docHref('create payment', 'a b', 'public')).toBe('/docs?doc=create%20payment#a%20b');
    expect(PUBLIC_DOCS_PATH).toBe('/docs');
  });

  it('sends a link to a dashboard page to the Example tab or to the sign-in page, which comes back to it', () => {
    expect(publicLinkTo('/developers?tab=example')).toBe('/docs?tab=example');
    expect(publicLinkTo('/developers')).toBe('/login?next=%2Fdevelopers');
    expect(publicLinkTo('/payments?create=1')).toBe('/login?next=%2Fpayments%3Fcreate%3D1');
  });
});

describe('/docs without an account', () => {
  it('shows the shell: skip link, brand, title, language, Sign in and the legal links; and both tabs', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('link', { name: 'Cash.ew home' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('heading', { level: 1, name: 'Documentation' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', LEGAL_PATHS.terms);
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', LEGAL_PATHS.privacy);
    const tabs = within(screen.getByRole('tablist', { name: 'Documentation sections' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Documentation', 'Example project']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    // the dashboard's own chrome is not here
    expect(screen.queryByRole('tab', { name: 'API keys' })).not.toBeInTheDocument();
    expect(screen.queryByText('Public link')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /sidebar|main/i })).not.toBeInTheDocument();
  });

  it('makes NO API call at all: no session probe, no keys, no payments (documentation and example)', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await user.click(screen.getByRole('tab', { name: 'Example project' }));
    expect(await screen.findByRole('heading', { level: 2, name: /Example projects/ })).toBeInTheDocument();
    await user.click(within(screen.getByRole('radiogroup', { name: 'Example checkout' })).getByRole('radio', { name: 'MB WAY' }));
    await user.click(screen.getByRole('tab', { name: 'Documentation' }));
    await screen.findByRole('article', { name: 'API documentation' });
    expect(api.calls.map((c) => `${c.method} ${c.url}`)).toEqual([]);
    expect(api.fn).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/docs');
  });

  it('shows test-mode examples and says where the live keys are', async () => {
    await open();
    expect(screen.getByText(/Snippets are for/).textContent).toContain('Test mode');
    expect(screen.getByText(/Snippets are for/).textContent).toContain('sk_test_');
    expect(screen.getByText(/Live keys are created in the dashboard/)).toBeInTheDocument();
    expect(screen.queryByText(/Live mode/)).not.toBeInTheDocument();
  });

  it('opens the topic of the address, titles the page with it, and links topics inside /docs', async () => {
    const user = userEvent.setup();
    const { router } = await open('?doc=errors');
    expect(await screen.findByRole('heading', { level: 2, name: 'Errors' })).toBeInTheDocument();
    expect(document.title).toBe('Errors · Documentation · Cash.ew');
    const nav = screen.getByRole('navigation', { name: 'Documentation' });
    expect(within(nav).getByRole('link', { name: /Refunds/ })).toHaveAttribute('href', '/docs?doc=refunds');
    await user.click(within(nav).getByRole('link', { name: /Refunds/ }));
    expect(here(router)).toBe('/docs?doc=refunds');
    expect(await screen.findByRole('heading', { level: 2, name: 'Refunds' })).toBeInTheDocument();
    expect(document.title).toBe('Refunds · Documentation · Cash.ew');
    // back and forward work, like deep links
    await router.navigate(-1);
    expect(await screen.findByRole('heading', { level: 2, name: 'Errors' })).toBeInTheDocument();
    expect(here(router)).toBe('/docs?doc=errors');
  });

  it('keeps a #section deep link', async () => {
    const { router } = await open('?doc=create-payment#parameters');
    expect(here(router)).toBe('/docs?doc=create-payment#parameters');
    expect(await screen.findByRole('heading', { level: 2, name: 'Create a payment' })).toBeInTheDocument();
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
  });

  it('an unknown topic falls back to the first one, like in the dashboard', async () => {
    await open('?doc=does-not-exist');
    expect(await screen.findByRole('heading', { level: 2, name: 'Overview' })).toBeInTheDocument();
    expect(document.title).toBe('Overview · Documentation · Cash.ew');
  });

  it('replaces every action that needs an account by a sign-in link', async () => {
    await open('?doc=first-payment');
    expect(screen.getByRole('link', { name: 'Open API keys' })).toHaveAttribute('href', '/login?next=%2Fdevelopers');
    expect(screen.getByRole('link', { name: 'Create payment' })).toHaveAttribute('href', '/login?next=%2Fpayments%3Fcreate%3D1');
    expect(screen.queryByRole('link', { name: 'Open API keys' })!.getAttribute('href')).not.toContain('/developers?tab');
  });

  it('the Example project topic links to the public Example tab', async () => {
    await open('?doc=example-project');
    expect(screen.getByRole('link', { name: 'Open Example project' })).toHaveAttribute('href', '/docs?tab=example');
  });

  it('the Example project tab: selected by ?tab=example, three checkouts, downloads, and a sign-in link instead of the test button', async () => {
    const user = userEvent.setup();
    goPublic('?tab=example&checkout=wallets');
    const api = noApi();
    const { router } = renderApp('/docs?tab=example&checkout=wallets');
    expect(await screen.findByRole('heading', { level: 2, name: /Example projects/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Example project' })).toHaveAttribute('aria-selected', 'true');
    expect(
      within(screen.getByRole('radiogroup', { name: 'Example checkout' })).getByRole('radio', { name: 'Card, Apple Pay and Google Pay' }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(document.title).toBe('Example project · Documentation · Cash.ew');

    const tryCard = screen.getByRole('region', { name: 'Try this checkout in test mode' });
    expect(within(tryCard).queryByRole('button', { name: 'Open the test checkout' })).not.toBeInTheDocument();
    const signIn = within(tryCard).getByRole('link', { name: 'Sign in to try it in test mode' });
    expect(signIn).toHaveAttribute('href', `/login?next=${encodeURIComponent('/developers?tab=example&checkout=wallets')}`);
    expect(tryCard.querySelector('pre code')!.textContent).toContain('POST /api/payment-sessions'); // the request is still shown
    expect(within(tryCard).getByText(/Nothing is sent from this page/)).toBeInTheDocument();

    // links of the steps stay inside the public page
    const steps = screen.getByRole('region', { name: 'Run it in 4 steps' });
    expect(within(steps).getByRole('link', { name: /Developers > API keys/ })).toHaveAttribute('href', '/login?next=%2Fdevelopers');
    expect(within(steps).getByRole('link', { name: /Test mode & test cards/ })).toHaveAttribute('href', '/docs?doc=test-mode');
    expect(screen.getByRole('link', { name: 'Documentation tab' })).toHaveAttribute('href', '/docs');

    // the files are the same as in the dashboard, and switching checkout keeps the page
    await user.click(within(screen.getByRole('radiogroup', { name: 'Example checkout' })).getByRole('radio', { name: 'MB WAY' }));
    expect(router.state.location.pathname).toBe('/docs');
    expect(router.state.location.search).toBe('?tab=example&checkout=mbway');
    const mbway = projectFiles(window.location.origin, 'mbway').find((f) => f.path === 'server.js')!;
    await user.click(within(screen.getByRole('navigation', { name: 'Project files' })).getByRole('button', { name: 'server.js' }));
    expect(screen.getByLabelText('Source code of server.js').textContent).toBe(mbway.content);
    expect(api.calls).toEqual([]);

    // back to the documentation: the checkout parameter goes away with the tab
    await user.click(screen.getByRole('tab', { name: 'Documentation' }));
    expect(router.state.location.search).toBe('');
  });
});
