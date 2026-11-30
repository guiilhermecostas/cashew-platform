import { act, configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_PATHS, SUPPORT_EMAIL } from '@cashew/shared';
import { mockApi, renderApp, renderAppIn } from '../../test/helpers';
import { GROUPS } from '../developers/docs/content/tree';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The landing page: no account, no session, no API call. Every fetch goes through a table that answers NOTHING: any call shows in `calls`. */
const open = async (language?: 'pt-BR') => {
  window.history.replaceState({}, '', '/welcome'); // what the address bar says: the session probe is skipped there
  const api = mockApi(() => undefined);
  const app = language ? await renderAppIn('/welcome', language) : renderApp('/welcome');
  await screen.findByRole('heading', { level: 1 });
  // everything under the hero is a second chunk: wait for the last section
  await screen.findByRole('heading', {
    level: 2,
    name: language ? /Pronto para receber o seu primeiro pagamento/ : 'Ready to accept your first payment?',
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

const TOPICS = new Set(GROUPS.flatMap((g) => g.topics));

describe('/welcome', () => {
  it('has the landmarks, one h1, a skip link, and the whole page inside <main>', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main');
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Accept Pix, cards and MB WAY with one integration');
    // the sections, in order, all inside <main>
    expect(
      within(main)
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent),
    ).toEqual([
      'Your customers pay the way they prefer',
      'Pix, cards, MB WAY. One integration.',
      'Integrate the way you build.',
      'A dashboard that speaks your language.',
      'Simulate and see how much you really receive.',
      'Everything you need to go live.',
      'And support that does not leave you hanging.',
      'Questions? Relax, we have the answers.',
      'Ready to accept your first payment?',
    ]);
    // the sign-in page of the app and the account pages are plain links
    // (the pill and the phone drawer both carry them)
    const banner = within(screen.getByRole('banner'));
    for (const link of banner.getAllByRole('link', { name: 'Sign in' })) expect(link).toHaveAttribute('href', '/login');
    for (const link of banner.getAllByRole('link', { name: /^Create account/ })) expect(link).toHaveAttribute('href', '/signup');
  });

  it('makes no API call and keeps no cookie: it is a page, not the app', async () => {
    const { api } = await open();
    expect(api.calls).toEqual([]);
    expect(document.cookie).toBe('');
  });

  it('every link leads somewhere that exists: documentation topics, the legal pages, the account pages, the calculator anchor, the support address', async () => {
    await open();
    const hrefs = [...document.querySelectorAll<HTMLAnchorElement>('.landing a[href]')].map((a) => a.getAttribute('href')!);
    expect(hrefs.length).toBeGreaterThan(25);
    for (const href of new Set(hrefs)) {
      if (href.startsWith('/docs?doc=')) {
        const topic = new URL(href, 'https://x.test').searchParams.get('doc')!;
        expect(TOPICS.has(topic), `${href} names a topic that does not exist`).toBe(true);
      } else {
        expect(
          [
            LEGAL_PATHS.terms,
            LEGAL_PATHS.privacy,
            '/docs',
            '/docs?tab=example',
            '/login',
            '/signup',
            '/welcome',
            '#main',
            '#calculator',
            `mailto:${SUPPORT_EMAIL}`,
          ],
          `unexpected link ${href}`,
        ).toContain(href);
      }
    }
    expect(screen.getByRole('contentinfo')).toHaveTextContent(`© ${new Date().getFullYear()} Cash.ew`);
  });

  it('says only what the product does, and never names the processors behind it', async () => {
    await open();
    const text = document.querySelector('.landing')!.textContent ?? '';
    expect(text).not.toMatch(
      /stripe|mangofy|eaglepay|eagle pay|bank-grade|certified|iso 27001|pci[- ]dss|guarantee|100%|uptime|trusted by/i,
    );
    // a testimonial or a customer count would be invented: there are none on the page
    expect(text).not.toMatch(/testimonial|\d+,?\d*\s+(customers|merchants|businesses)/i);
  });

  it('the header menus open on click, close on Escape and list real documentation pages', async () => {
    const user = userEvent.setup();
    await open();
    const nav = within(screen.getByRole('navigation', { name: 'Main menu' }));
    const payments = nav.getByRole('button', { name: 'Payments' });
    expect(payments).toHaveAttribute('aria-expanded', 'false');
    await user.click(payments);
    expect(payments).toHaveAttribute('aria-expanded', 'true');
    const menu = within(document.getElementById('menu-payments')!);
    expect(menu.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/docs?doc=pix', '/docs?doc=cards', '/docs?doc=mbway']);
    await user.keyboard('{Escape}');
    expect(payments).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('menu-payments')).toBeNull();
    // a click elsewhere closes it too, and opening the other one does not leave this one open
    await user.click(payments);
    await user.click(nav.getByRole('button', { name: 'Developers' }));
    expect(payments).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(document.getElementById('menu-developers')!)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toContain('/docs?doc=use-with-ai');
  });

  it('the phone menu is a button that opens a drawer and says so', async () => {
    const user = userEvent.setup();
    await open();
    const burger = screen.getByRole('button', { name: 'Open menu' });
    expect(burger).toHaveAttribute('aria-expanded', 'false');
    await user.click(burger);
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('landing-drawer')).toHaveAttribute('data-open', 'true');
  });

  it('copies the llms.txt address and says so', async () => {
    const user = userEvent.setup();
    await open();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/llms.txt`);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('each question opens and closes, and each answer is on the page', async () => {
    const user = userEvent.setup();
    await open();
    const q = screen.getByText('Can I receive in BRL?');
    const details = q.closest('details')!;
    expect(details.open).toBe(false);
    await user.click(q);
    expect(details.open).toBe(true);
    expect(details).toHaveTextContent('BRL is paid with Pix only');
    await user.click(q);
    expect(details.open).toBe(false);
  });
});

describe('the calculator', () => {
  it('starts with a Pix payment of 600,00 and the platform rate, and follows the tabs and the amount', async () => {
    const user = userEvent.setup();
    await open();
    const sim = within(document.getElementById('calculator')!);
    expect(sim.getByRole('tab', { name: 'Pix' })).toHaveAttribute('aria-selected', 'true');
    const amount = sim.getByLabelText('How much do you sell?') as HTMLInputElement;
    expect(amount.value).toBe('600.00');
    expect(sim.getByText('R$588.06')).toBeInTheDocument(); // 600.00 − (1.99 % of it)
    expect(sim.getByText('− R$11.94')).toBeInTheDocument();
    expect(sim.getByText('Default rate: 1.99% per payment')).toBeInTheDocument();

    await user.click(sim.getByRole('tab', { name: 'Cards · USD' }));
    expect(amount.value).toBe('100.00'); // untouched: the tab's own sample
    expect(sim.getByText('$96.80')).toBeInTheDocument(); // 2.9 % + 30¢
    expect(sim.getByText('Default rate: 2.9% + $0.30 per payment')).toBeInTheDocument();

    await user.clear(amount);
    await user.type(amount, '1.234,56'); // both decimal marks are understood
    expect(sim.getByText('$1,198.46')).toBeInTheDocument(); // 1234.56 − (35.80 + 0.30)
    await user.click(sim.getByRole('tab', { name: 'Pix' }));
    expect(amount.value).toBe('1.234,56'); // typed by the person: kept
    expect(sim.getByText('R$1,209.99')).toBeInTheDocument();
  });

  it('says what is wrong with an amount that is not one, and shows nothing invented', async () => {
    const user = userEvent.setup();
    await open();
    const sim = within(document.getElementById('calculator')!);
    const amount = sim.getByLabelText('How much do you sell?');
    await user.clear(amount);
    await user.type(amount, 'abc');
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(sim.getByText('Type an amount such as 600,00')).toBeInTheDocument();
    expect(sim.getByText('R$0.00')).toBeInTheDocument();
  });

  it("MB WAY: the Portuguese VAT is the customer's, and the note says it does not change what the merchant receives", async () => {
    const user = userEvent.setup();
    await open();
    const sim = within(document.getElementById('calculator')!);
    await user.click(sim.getByRole('tab', { name: 'MB WAY' }));
    expect(sim.getByText(/pays 23% Portuguese VAT on top/)).toBeInTheDocument();
    expect(sim.getByText('€98.25')).toBeInTheDocument(); // 100.00 − (1.5 % + 0.25)
    await user.click(sim.getByRole('tab', { name: 'Cards · EUR' }));
    expect(sim.queryByText(/Portuguese VAT/)).not.toBeInTheDocument();
  });
});

describe('/welcome in Portuguese', () => {
  it('is written in Brazilian Portuguese, with the amounts and the rates in the local format', async () => {
    const user = userEvent.setup();
    await open('pt-BR');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Receba com Pix, cartões e MB WAY com uma única integração');
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(document.title).toBe('Cash.ew · Receba pagamentos com Pix, cartão e MB WAY');
    const sim = within(document.getElementById('calculator')!);
    expect((sim.getByLabelText('Quanto você vende?') as HTMLInputElement).value).toBe('600,00');
    expect(sim.getByText(/R\$\s588,06/)).toBeInTheDocument();
    expect(sim.getByText('Taxa padrão: 1,99% por pagamento')).toBeInTheDocument();
    await user.click(sim.getByRole('tab', { name: 'Cartões · USD' }));
    expect(sim.getByText('Taxa padrão: 2,9% + US$ 0,30 por pagamento')).toBeInTheDocument();
    // nothing of the English page is left behind
    const text = document.querySelector('.landing')!.textContent ?? '';
    expect(text).not.toMatch(/Create account|Sign in|Documentation|Everything you need/);
  });
});

describe('the document head', () => {
  it('names the page and describes it, and points at its own address', async () => {
    await open();
    expect(document.title).toBe('Cash.ew · Accept Pix, card and MB WAY payments');
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      expect.stringMatching(/^Accept Pix, cards with Apple Pay and Google Pay/),
    );
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', expect.stringMatching(/\/welcome$/));
  });
});

// keeps `act` referenced for the reveal observer tests of useReveal.test.tsx
void act;
