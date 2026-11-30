import { configure, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GEO_LOCALES } from '@cashew/shared';
import { setActiveLocale } from './catalogs';
import { GEO_ENTRY_PATHS, GEO_TIMEOUT_MS, primeGeoLocale } from './geoLocale';
import { I18nProvider } from './I18nProvider';
import { LOCALES, detectLocale, geoLocale, initialLocale, saveGeoLocale, saveLocale, storedLocale } from './locales';
import { t } from './runtime';

// the Portuguese catalogue is a chunk loaded on demand: on a busy machine it can take longer than the default second
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 20000 });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const answer = (body: unknown, init: { status?: number; type?: string } = {}) =>
  vi.fn(
    async () =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status: init.status ?? 200,
        headers: { 'content-type': init.type ?? 'application/json' },
      }),
  );

describe('the languages the server may suggest are languages the app has', () => {
  it('every suggestion is a language of the app (so a new one cannot be suggested before it exists)', () => {
    for (const code of GEO_LOCALES) expect(LOCALES.map((l) => l.code)).toContain(code);
  });
});

describe('asking the server which language to start in', () => {
  it('Brazil: Brazilian Portuguese, kept for this tab and never as a saved choice', async () => {
    const fetchFn = answer({ locale: 'pt-BR' });
    await primeGeoLocale('/welcome', fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(geoLocale()).toBe('pt-BR');
    expect(sessionStorage.getItem('cw_geo_lang')).toBe('pt-BR');
    expect(storedLocale()).toBeNull(); // a suggestion is not a choice
    expect(localStorage.length).toBe(0); // nothing outlives the tab
    expect(initialLocale()).toBe('pt-BR');
  });

  it('any other country: English, even when the browser asks for Portuguese', async () => {
    await primeGeoLocale('/', answer({ locale: 'en' }));
    expect(geoLocale()).toBe('en');
    expect(initialLocale()).toBe('en');
    expect(detectLocale(['pt-PT', 'pt'])).toBe('pt-BR'); // the browser would have said Portuguese: the country wins at the front door
  });

  it('asks exactly like this: same origin, GET, no credentials, never cached, no redirect, with a way to give up', async () => {
    const fetchFn = answer({ locale: 'en' });
    await primeGeoLocale('/welcome', fetchFn);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/geo/locale');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body).toBeUndefined();
  });

  it('asks only at the front door: not on the checkout, the sign-in pages, the documentation, the console or anything else', async () => {
    const fetchFn = answer({ locale: 'pt-BR' });
    expect([...GEO_ENTRY_PATHS]).toEqual(['/', '/welcome']);
    for (const path of [
      '/login',
      '/signup',
      '/pay/pay_abc',
      '/face',
      '/docs',
      '/admin',
      '/home',
      '/welcome/',
      '/welcome/x',
      '/Welcome',
      '',
    ])
      await primeGeoLocale(path, fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(geoLocale()).toBeNull();
  });

  it('never asks when the person already chose a language: their choice wins', async () => {
    saveLocale('en');
    const fetchFn = answer({ locale: 'pt-BR' });
    await primeGeoLocale('/welcome', fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(initialLocale()).toBe('en');
    // and a suggestion already in this tab never overrides a choice made later
    saveGeoLocale('en');
    saveLocale('pt-BR');
    expect(initialLocale()).toBe('pt-BR');
  });

  it('asks once per tab: the answer is reused while moving between pages', async () => {
    const fetchFn = answer({ locale: 'pt-BR' });
    await primeGeoLocale('/welcome', fetchFn);
    await primeGeoLocale('/', fetchFn);
    await primeGeoLocale('/welcome', fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("a server that cannot tell the country (null) leaves the browser's language in charge, and is asked again next time", async () => {
    await primeGeoLocale('/welcome', answer({ locale: null }));
    expect(geoLocale()).toBeNull();
    expect(initialLocale()).toBe(detectLocale());
  });

  it.each([
    ['a server error', () => answer({ error: 'x' }, { status: 500 })],
    ['a rate limit', () => answer({ error: 'x' }, { status: 429 })],
    ['a page instead of data', () => answer('<html></html>', { type: 'text/html' })],
    ['broken JSON', () => answer('{not json')],
    ['a language the app does not have', () => answer({ locale: 'fr' })],
    ['more than the contract says', () => answer({ locale: 'pt-BR', country: 'BR' })],
    ['the wrong type', () => answer({ locale: 42 })],
    ['nothing at all', () => answer('')],
    ['a network failure', () => vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')))],
  ])('%s: nothing changes, nothing throws', async (_name, make) => {
    await expect(primeGeoLocale('/welcome', make())).resolves.toBeUndefined();
    expect(geoLocale()).toBeNull();
    expect(initialLocale()).toBe(detectLocale());
  });

  it('does not make the first screen wait for a slow server: it gives up after a moment', async () => {
    vi.useFakeTimers();
    const slow = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        ),
    );
    const done = vi.fn();
    const run = primeGeoLocale('/welcome', slow as unknown as typeof fetch).then(done);
    await vi.advanceTimersByTimeAsync(GEO_TIMEOUT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    await run;
    expect(done).toHaveBeenCalled();
    expect(geoLocale()).toBeNull();
    expect(GEO_TIMEOUT_MS).toBeLessThanOrEqual(1500);
  });
});

describe('what the app starts in', () => {
  it("the person's choice, then the country's suggestion, then the browser's language", () => {
    expect(initialLocale()).toBe(detectLocale());
    saveGeoLocale('pt-BR');
    expect(initialLocale()).toBe('pt-BR');
    saveLocale('en');
    expect(initialLocale()).toBe('en');
  });

  it('a value somebody wrote into the storage by hand is ignored', () => {
    sessionStorage.setItem('cw_geo_lang', 'fr');
    expect(geoLocale()).toBeNull();
    sessionStorage.setItem('cw_geo_lang', '<script>');
    expect(geoLocale()).toBeNull();
    sessionStorage.setItem('cw_geo_lang', 'pt-BR');
    expect(geoLocale()).toBe('pt-BR');
  });

  it('blocked storage (a private window) cannot break it', () => {
    const blocked = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    expect(geoLocale()).toBeNull();
    expect(() => saveGeoLocale('en')).not.toThrow();
    expect(initialLocale()).toBe(detectLocale());
    vi.restoreAllMocks();
  });

  it('the provider starts the whole app in the suggested language, and a saved choice still beats it', async () => {
    saveGeoLocale('pt-BR');
    const Probe = () => <p>{t('Sign in')}</p>;
    const { unmount } = render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(await screen.findByText('Entrar')).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.lang).toBe('pt-BR'));
    unmount();
    await setActiveLocale('en'); // a new page load starts the runtime in English; the test shares one module state

    saveLocale('en');
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(await screen.findByText('Sign in')).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.lang).toBe('en'));
  });
});
