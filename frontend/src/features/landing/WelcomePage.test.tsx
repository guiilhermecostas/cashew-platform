import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_PATHS } from '@cashew/shared';
import { mockApi, renderApp, renderAppIn } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The landing page: no account, no session, no API call. Every fetch goes through a table that answers NOTHING: any call shows in `calls`. */
const open = async (language?: 'pt-BR') => {
  window.history.replaceState({}, '', '/welcome'); // what the address bar says: the session probe is skipped there
  const api = mockApi(() => undefined);
  const app = language ? await renderAppIn('/welcome', language) : renderApp('/welcome');
  await screen.findByRole('heading', { level: 1 });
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
      'How it works',
      'What you get',
      'For developers',
      'Try a payment in test mode',
    ]);
    // every h3 sits under an h2 (no level is skipped)
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
    levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
  });

  it('lists the steps in order and only the features the platform has', async () => {
    await open();
    const how = screen.getByRole('region', { name: 'How it works' });
    expect(
      within(how)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Create a payment', 'Send the customer to the checkout', 'Read the verified result', 'Follow the money']);
    const what = screen.getByRole('region', { name: 'What you get' });
    expect(
      within(what)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([
      'Hosted checkout',
      'MB WAY',
      'Signed webhooks',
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
    expect(href('Create account', main)).toEqual(['/signup', '/signup']);
    expect(href('Read the documentation', main)).toEqual(['/docs', '/docs']);
    expect(href('Sign in', main)).toEqual(['/login']);
    expect(href('Open the example project', main)).toEqual(['/docs?tab=example']);
    const footer = screen.getByRole('contentinfo');
    expect(href('Terms of Service', footer)).toEqual([LEGAL_PATHS.terms]);
    expect(href('Privacy Policy', footer)).toEqual([LEGAL_PATHS.privacy]);
    expect(href('Documentation', footer)).toEqual(['/docs']);
    expect(href('Sign in', footer)).toEqual(['/login']);
    expect(footer).toHaveTextContent(`© ${new Date().getFullYear()} Cash.ew`);
  });

  it('shows no price, statistic or customer claim', async () => {
    await open();
    const text = document.body.textContent ?? '';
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
    expect(screen.queryByRole('img', { name: /./ })).toBeNull();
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
      'Como funciona',
      'O que você recebe',
      'Para desenvolvedores',
      'Experimente um pagamento no modo de teste',
    ]);
    expect(screen.getByRole('link', { name: 'Abrir o projeto de exemplo' })).toHaveAttribute('href', '/docs?tab=example');
    expect(screen.getByRole('navigation', { name: 'Rodapé' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Termos de Serviço' })).toHaveAttribute('href', LEGAL_PATHS.terms);
    expect(screen.queryByText('How it works')).not.toBeInTheDocument();
  });
});
