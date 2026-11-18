import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { dateFormatter, formatDate, formatNumber, formatRelative, money } from '../lib/format';
import { mockApi, renderApp, session } from '../test/helpers';
import { loadDocs, setActiveLocale } from './catalogs';
import { DEFAULT_LOCALE, LOCALES, detectLocale, initialLocale, isLocale, saveLocale, storedLocale } from './locales';
import { I18nProvider, useLocale } from './I18nProvider';
import { activate, currentLocale, extend, hasTranslation, msg, rich, t, tc, tn, tServer } from './runtime';
import ptApp, { serverKeys } from './pt-BR/index';
import ptDocs from './pt-BR/docs';

afterEach(() => vi.unstubAllGlobals());
const pt = () => activate('pt-BR', [{ ...ptApp, ...CASES }], [...serverKeys, ...Object.keys(CASES)]);
/** Entries used only by these tests (the real catalogue has its own check: npm run i18n:check). */
const CASES = {
  'Hello, {name}': 'Olá, {name}',
  '{n} payment|{n} payments': '{n} pagamento|{n} pagamentos',
  'status\u0004Open': 'Aberto',
  'Read the <link>guide</link> now': 'Leia o <link>guia</link> agora',
  'Try again in {n} minutes.': 'Tente novamente em {n} minutos.',
  'Incorrect email or password.': 'E-mail ou senha incorretos.',
};

describe('the runtime', () => {
  it('English is the source: a text comes back as it is, with its values filled in as text', () => {
    expect(t('Hello, {name}', { name: 'Ada' })).toBe('Hello, Ada');
    expect(t('No such entry anywhere')).toBe('No such entry anywhere');
    expect(t('{unknown} stays', { other: 1 })).toBe('{unknown} stays');
    expect(currentLocale()).toBe('en');
  });

  it('a translated text is looked up by its English text; one that is missing shows English, never a key or a blank', () => {
    pt();
    expect(t('Hello, {name}', { name: 'Ada' })).toBe('Olá, Ada');
    expect(t('Something new that nobody translated')).toBe('Something new that nobody translated');
    expect(hasTranslation('Hello, {name}')).toBe(true);
    expect(hasTranslation('Nope')).toBe(false);
  });

  it('values are TEXT: nothing in a value or in a translation is ever turned into markup', () => {
    pt();
    const out = t('Hello, {name}', { name: '<img src=x onerror=alert(1)>' });
    expect(out).toBe('Olá, <img src=x onerror=alert(1)>');
    const { container } = render(<p>{out}</p>);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('Olá, <img src=x onerror=alert(1)>');
  });

  it('plurals use the rules of the language: Portuguese says "0 pagamento" (like 1), English says "0 payments"', () => {
    expect(tn(1, '{n} payment', '{n} payments')).toBe('1 payment');
    expect(tn(0, '{n} payment', '{n} payments')).toBe('0 payments');
    expect(tn(1234, '{n} payment', '{n} payments')).toBe('1,234 payments');
    pt();
    expect(tn(1, '{n} payment', '{n} payments')).toBe('1 pagamento');
    expect(tn(0, '{n} payment', '{n} payments')).toBe('0 pagamento');
    expect(tn(2, '{n} payment', '{n} payments')).toBe('2 pagamentos');
    expect(tn(1234, '{n} payment', '{n} payments')).toBe('1.234 pagamentos');
  });

  it('a context separates two meanings of the same English word', () => {
    expect(tc('status', 'Open')).toBe('Open');
    pt();
    expect(tc('status', 'Open')).toBe('Aberto');
    expect(tc('verb', 'Open')).toBe('Open'); // another context: no entry, English
  });

  it('rich text: the code decides what each marked part becomes; an unknown tag is plain text, never markup', () => {
    pt();
    const { container } = render(<p>{rich('Read the <link>guide</link> now', { link: (c) => <a href="/docs">{c}</a> })}</p>);
    expect(container.textContent).toBe('Leia o guia agora');
    expect(container.querySelector('a')?.textContent).toBe('guia');
    const bad = render(<p>{rich('Read the <link>guide</link> now', {})}</p>);
    expect(bad.container.textContent).toBe('Leia o guia agora');
    expect(bad.container.querySelector('a')).toBeNull();
    // a catalogue text that tries to bring its own element does not get one
    activate('pt-BR', [{ Plain: 'Texto <script>alert(1)</script>' }]);
    const xss = render(<p>{rich('Plain', {})}</p>);
    expect(xss.container.querySelector('script')).toBeNull();
  });

  it('text from the server: exact, or matched to an entry that has values; anything else stays as the server wrote it', () => {
    expect(tServer('Incorrect email or password.')).toBe('Incorrect email or password.'); // English: untouched
    pt();
    expect(tServer('Incorrect email or password.')).toBe('E-mail ou senha incorretos.');
    expect(tServer('Try again in 5 minutes.')).toBe('Tente novamente em 5 minutos.');
    expect(tServer('Try again in 90 minutes.')).toBe('Tente novamente em 90 minutos.');
    expect(tServer('An error nobody translated (12).')).toBe('An error nobody translated (12).');
    // a pattern is matched whole: a longer sentence that merely contains it is not
    expect(tServer('Oops. Try again in 5 minutes. Or never.')).toBe('Oops. Try again in 5 minutes. Or never.');
  });

  it('msg marks a text for extraction and returns it unchanged', () => {
    expect(msg('A label')).toBe('A label');
  });

  it('a part added later (the documentation) extends the active language', () => {
    pt();
    expect(t('Docs only')).toBe('Docs only');
    extend({ 'Docs only': 'Só documentação' });
    expect(t('Docs only')).toBe('Só documentação');
  });
});

describe('languages', () => {
  it('knows English (the source) and Brazilian Portuguese', () => {
    expect(LOCALES.map((l) => [l.code, l.short])).toEqual([
      ['en', 'EN'],
      ['pt-BR', 'PT-BR'],
    ]);
    expect(DEFAULT_LOCALE).toBe('en');
    expect(isLocale('pt-BR')).toBe(true);
    for (const bad of ['pt', 'fr', '', null, undefined, 42, '__proto__', 'pt-BR<script>']) expect(isLocale(bad)).toBe(false);
  });

  it('detects the browser language: any Portuguese is pt-BR, English and the rest are English', () => {
    expect(detectLocale(['pt-BR', 'en'])).toBe('pt-BR');
    expect(detectLocale(['pt'])).toBe('pt-BR');
    expect(detectLocale(['pt-PT'])).toBe('pt-BR');
    expect(detectLocale(['en-GB', 'pt'])).toBe('en'); // the first language that is supported wins
    expect(detectLocale(['fr-FR', 'pt-BR'])).toBe('pt-BR');
    expect(detectLocale(['fr', 'de'])).toBe('en');
    expect(detectLocale([])).toBe('en');
  });

  it('remembers the choice, and ignores anything in storage that is not a language of ours', () => {
    expect(storedLocale()).toBeNull();
    saveLocale('pt-BR');
    expect(storedLocale()).toBe('pt-BR');
    expect(initialLocale()).toBe('pt-BR');
    window.localStorage.setItem('cw_lang', '<script>alert(1)</script>');
    expect(storedLocale()).toBeNull();
    window.localStorage.setItem('cw_lang', 'xx-XX');
    expect(initialLocale()).toBe(detectLocale());
  });

  it('works when storage is blocked (the choice lasts for the visit)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(storedLocale()).toBeNull();
    expect(() => saveLocale('pt-BR')).not.toThrow();
    vi.restoreAllMocks();
  });
});

describe('the staff console', () => {
  it('follows the saved choice like the app, loads its own texts (a separate chunk) only there, and can be switched', async () => {
    saveLocale('pt-BR');
    window.history.pushState({}, '', '/admin/payments');
    try {
      render(
        <I18nProvider>
          <Probe />
        </I18nProvider>,
      );
      expect(await screen.findByTestId('current')).toHaveTextContent('pt-BR');
      expect(screen.getByTestId('text')).toHaveTextContent('Sair');
      expect(screen.getByTestId('staff')).toHaveTextContent('Console da equipe'); // from the staff catalogue
      expect(document.documentElement.lang).toBe('pt-BR');
      await userEvent.click(screen.getByText('en')); // and it can go back to English
      expect(screen.getByTestId('current')).toHaveTextContent('en');
      expect(storedLocale()).toBe('en');
    } finally {
      window.history.pushState({}, '', '/');
      saveLocale('en');
    }
  });

  it('the staff texts are NOT part of the app catalogue (merchants never download them)', async () => {
    const staff = (await import('./pt-BR/admin/index')).default;
    expect(staff['Staff console']).toBe('Console da equipe');
    expect(ptApp['Staff console']).toBeUndefined();
  });
});

describe('the catalogues', () => {
  it('Portuguese loads on demand and the documentation part separately', async () => {
    await setActiveLocale('pt-BR');
    expect(currentLocale()).toBe('pt-BR');
    expect(t('Sign out')).toBe('Sair');
    await loadDocs('pt-BR');
    activate('en', []);
    expect(currentLocale()).toBe('en');
    expect(t('Sign out')).toBe('Sign out'); // English needs nothing
    await loadDocs('en'); // nothing to load, nothing breaks
  });

  it('no translation brings markup, and none is empty (rich texts keep only the tags of their English)', () => {
    for (const [k, v] of [...Object.entries(ptApp), ...Object.entries(ptDocs)]) {
      expect(v.trim(), k).not.toBe('');
      if (!/<\w+>/.test(k)) expect(v, k).not.toMatch(/<[a-z!/]/i);
    }
  });
});

describe('formatting follows the language', () => {
  it('English keeps the formats it always had', () => {
    expect(money(123456, 'USD')).toBe('$1,234.56');
    expect(formatNumber(1234567.5)).toBe('1,234,567.5');
    expect(formatDate('2026-11-16T12:00:00Z')).toBe('16 Nov 2026');
    expect(formatRelative('2026-11-16T10:00:00Z', Date.parse('2026-11-16T12:00:00Z'))).toBe('2 hours ago');
  });

  it('Portuguese uses its own: comma decimals, dots for thousands, its month names and relative time', async () => {
    await setActiveLocale('pt-BR');
    expect(money(123456, 'USD')).toMatch(/^US\$\s1\.234,56$/); // a no-break space, whatever Intl uses
    expect(money(123456, 'EUR')).toMatch(/^€\s?1\.234,56$/);
    expect(money(-500, 'USD', { signed: true })).toMatch(/^-US\$\s?5,00$/);
    expect(formatNumber(1234567.5)).toBe('1.234.567,5');
    expect(formatDate('2026-11-16T12:00:00Z')).toMatch(/^16 de nov\.? de 2026$/);
    expect(formatRelative('2026-11-16T10:00:00Z', Date.parse('2026-11-16T12:00:00Z'))).toBe('há 2 horas');
    expect(dateFormatter({ month: 'long', timeZone: 'UTC' }).format(new Date('2026-03-05T00:00:00Z'))).toBe('março');
  });
});

describe('the server speaks English; the person reads their language', () => {
  it('an API error is translated where it is created, field messages included, and keeps its code', async () => {
    pt();
    const e = new ApiError(401, 'invalid_credentials', 'Incorrect email or password.', { password: 'Try again in 7 minutes.' });
    expect(e.message).toBe('E-mail ou senha incorretos.');
    expect(e.fields).toEqual({ password: 'Tente novamente em 7 minutos.' });
    expect(e.code).toBe('invalid_credentials');
    expect(new ApiError(500, 'unknown', 'Unknown to the catalogue').message).toBe('Unknown to the catalogue');
  });
});

function Probe() {
  const { locale, setLocale } = useLocale();
  return (
    <div>
      <span data-testid="current">{locale}</span>
      <span data-testid="text">{t('Sign out')}</span>
      <span data-testid="staff">{t('Staff console')}</span>
      <button onClick={() => void setLocale('pt-BR')}>go</button>
      <button onClick={() => void setLocale('en')}>en</button>
      <button onClick={() => void setLocale('xx' as never)}>bad</button>
    </div>
  );
}

describe('the provider and the account menu', () => {
  it('starts in English with nothing to load; switching loads Portuguese first, then changes the whole screen, the page language and the saved choice at once', async () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('text')).toHaveTextContent('Sign out');
    expect(document.documentElement.lang).toBe('en');
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('text')).toHaveTextContent('Sair'));
    expect(screen.getByTestId('current')).toHaveTextContent('pt-BR');
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(storedLocale()).toBe('pt-BR');
    await userEvent.click(screen.getByText('bad')); // an unknown language is refused
    expect(screen.getByTestId('current')).toHaveTextContent('pt-BR');
  });

  it('a saved language is used from the first paint (the page waits for its small catalogue, nothing flashes in English)', async () => {
    saveLocale('pt-BR');
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('text')).toHaveTextContent('Sair');
    expect(screen.queryByText('Sign out')).toBeNull();
  });

  it('the account menu shows the language beside the person ("EN"), and choosing Português changes the page', async () => {
    const user = userEvent.setup();
    mockApi((url) => {
      if (url.startsWith('/api/auth/session')) return { body: session() };
      return url.startsWith('/api/') ? { body: { data: [], nextCursor: null, totals: [], series: [] } } : undefined;
    });
    renderApp('/settings');
    const trigger = (await screen.findAllByRole('button', { name: 'Account menu for Ada Lovelace' }))[0]!;
    await user.click(trigger);
    const chip = await screen.findByRole('menuitem', { name: /Language: English/ });
    expect(chip).toHaveTextContent('EN');
    // it sits in the header, next to the name and e-mail
    const menu = screen.getByRole('menu');
    expect(menu.querySelector('.menu-head-row')).toContainElement(chip);
    expect(menu.querySelector('.menu-head-row')).toHaveTextContent('Ada Lovelace');
    expect(menu.querySelector('.menu-head-row')).toHaveTextContent('ada@example.com');
    await user.click(chip);
    expect(screen.getByRole('menuitemradio', { name: /English/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: /Português/ }));
    // the whole screen is now Portuguese, the address and the session are untouched
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Menu da conta de Ada Lovelace' }).length).toBeGreaterThan(0));
    expect(document.documentElement.lang).toBe('pt-BR');
    await user.click(screen.getAllByRole('button', { name: 'Menu da conta de Ada Lovelace' })[0]!);
    expect(await screen.findByRole('menuitem', { name: /Idioma: Português \(Brasil\)/ })).toHaveTextContent('PT-BR');
    expect(screen.getByRole('menuitem', { name: 'Sair' })).toBeInTheDocument();
  });
});
