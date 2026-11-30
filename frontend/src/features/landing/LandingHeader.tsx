import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { ArrowRight, Chevron, CloseIcon, MenuIcon } from './icons';
import { LOGO_SRC } from '../../assets/brand';

/** Where the header and the footer send people in the documentation: the topic ids of the public docs (`/docs?doc=…`). */
export const DOC = (topic: string) => `/docs?doc=${topic}`;

interface Item {
  href: string;
  title: string;
  text: string;
}
const paymentItems = (): Item[] => [
  { href: DOC('pix'), title: t('Pix'), text: t('Receive in BRL from customers in Brazil.') },
  { href: DOC('cards'), title: t('Cards'), text: t('Visa and Mastercard, with Apple Pay and Google Pay.') },
  { href: DOC('mbway'), title: t('MB WAY'), text: t('Receive in EUR from customers in Portugal.') },
];
const developerItems = (): Item[] => [
  { href: '/docs', title: t('Documentation'), text: t('Guides and API reference.') },
  { href: DOC('use-with-ai'), title: t('Use with AI'), text: t('Give your assistant the documentation.') },
  { href: DOC('webhooks-overview'), title: t('Webhooks'), text: t('Signed events for every payment.') },
  { href: '/docs?tab=example', title: t('Example project'), text: t('A working checkout to start from.') },
];

/** A button that opens a small menu of links. Closes on Escape, on a click outside and when focus leaves it. */
function Dropdown({ label, id, items }: { label: string; id: string; items: Item[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="lp-menu-wrap" ref={root} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)}>
      <button type="button" className="lp-nav-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {label}
        <Chevron />
      </button>
      {open && (
        <ul className="lp-menu" id={id}>
          {items.map((i) => (
            <li key={i.href}>
              <a href={i.href}>
                <b>{i.title}</b>
                <span>{i.text}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The floating pill. Plain links (a full page load): the next page starts the app and reads the session as if it had been opened from the address bar (the same
 * rule as `/docs`). On phones the menu is a drawer under the pill.
 */
export function LandingHeader() {
  const [drawer, setDrawer] = useState(false);
  return (
    <header className="lp-head">
      <div className="lp-wrap">
        <div className="lp-pill">
          <a href="/welcome" className="lp-brand" aria-label={t('Cash.ew home')}>
            <img src={LOGO_SRC} alt="" width="32" height="32" />
            <span>
              Cash<i>.</i>ew
            </span>
          </a>
          <nav className="lp-nav" aria-label={t('Main menu')}>
            <Dropdown id="menu-payments" label={t('Payments')} items={paymentItems()} />
            <Dropdown id="menu-developers" label={t('Developers')} items={developerItems()} />
            <a href="#calculator">{t('Pricing')}</a>
            <a href="/docs">{t('Docs')}</a>
          </nav>
          <div className="lp-head-end">
            <a className="lp-signin" href="/login">
              {t('Sign in')}
            </a>
            <a className="lp-btn lp-btn--primary" href="/signup">
              {t('Create account')}
            </a>
            <button
              type="button"
              className="lp-burger"
              aria-expanded={drawer}
              aria-controls="landing-drawer"
              aria-label={drawer ? t('Close menu') : t('Open menu')}
              onClick={() => setDrawer((d) => !d)}
            >
              {drawer ? <CloseIcon /> : <MenuIcon />}
            </button>
          </div>
        </div>
        <nav className="lp-drawer" id="landing-drawer" data-open={drawer} aria-label={t('Menu')}>
          <p>{t('Payments')}</p>
          {paymentItems().map((i) => (
            <a key={i.href} href={i.href}>
              {i.title}
            </a>
          ))}
          <p>{t('Developers')}</p>
          {developerItems().map((i) => (
            <a key={i.href} href={i.href}>
              {i.title}
            </a>
          ))}
          <p>{t('Account')}</p>
          <a href="#calculator" onClick={() => setDrawer(false)}>
            {t('Pricing')}
          </a>
          <a href="/login">{t('Sign in')}</a>
          <a href="/signup">
            {t('Create account')} <ArrowRight width={16} height={16} style={{ verticalAlign: '-3px' }} />
          </a>
        </nav>
      </div>
    </header>
  );
}
