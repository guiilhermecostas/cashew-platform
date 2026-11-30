import { useMemo, useRef } from 'react';
import { t, rich } from '../../i18n';
import { MethodLogo } from '../payments/MethodLogo';
import { Calculator } from './Calculator';
import { DashboardMock } from './DashboardMock';
import { Closing } from './Closing';
import { CopyField } from './CopyField';
import { DOC } from './LandingHeader';
import { ArrowRight, CardGlyph, FlaskGlyph, PhoneGlyph, PixGlyph } from './icons';
import { useReveal } from './useReveal';

/** The ways to pay, as a row of marks and names (every one of them is processed today). */
function MethodsStrip() {
  const items = [
    { key: 'pix', logo: <MethodLogo method="pix" />, name: t('Pix') },
    { key: 'visa', logo: <MethodLogo method="card" brand="visa" />, name: t('Visa') },
    { key: 'mc', logo: <MethodLogo method="card" brand="mastercard" />, name: t('Mastercard') },
    { key: 'apple', logo: <MethodLogo method="apple_pay" />, name: t('Apple Pay') },
    { key: 'google', logo: <MethodLogo method="google_pay" />, name: t('Google Pay') },
    { key: 'mbway', logo: <MethodLogo method="mbway" />, name: t('MB WAY') },
  ];
  return (
    <section className="lp-strip" aria-labelledby="lp-strip-title">
      <div className="lp-wrap" data-reveal>
        <h2 id="lp-strip-title" className="rv">
          {t('Your customers pay the way they prefer')}
        </h2>
        <ul>
          {items.map((i, n) => (
            <li key={i.key} className="rv" style={{ ['--i' as string]: n }}>
              <span aria-hidden="true">{i.logo}</span>
              {i.name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** "Pix, cards, MB WAY. One integration." and the four cards under it. */
function Statement() {
  const cards = [
    { key: 'pix', icon: <PixGlyph />, text: t('Pix in BRL for customers in Brazil') },
    { key: 'card', icon: <CardGlyph />, text: t('Cards, Apple Pay and Google Pay in USD and EUR') },
    { key: 'mbway', icon: <PhoneGlyph />, text: t('MB WAY in EUR for customers in Portugal') },
    { key: 'test', icon: <FlaskGlyph />, text: t('A test mode with simulators and no real money') },
  ];
  return (
    <section className="lp-statement" aria-labelledby="lp-statement-title">
      <div className="lp-wrap" data-reveal>
        <h2 id="lp-statement-title" className="lp-big rv">
          <em>{t('Pix, cards, MB WAY.')}</em> {t('One integration.')}
        </h2>
        <p className="lp-lead rv" style={{ ['--i' as string]: 1 }}>
          {t('Charge in BRL, USD and EUR from the same API, and see everything in the same dashboard.')}
        </p>
        <ul className="lp-cards">
          {cards.map((c, n) => (
            <li key={c.key} className="lp-card rv" style={{ ['--i' as string]: n + 2 }}>
              {c.icon}
              <p>{c.text}</p>
            </li>
          ))}
        </ul>
        <div className="lp-center-cta rv" style={{ ['--i' as string]: 6 }}>
          <a className="lp-btn lp-btn--primary" href="#calculator">
            {t('Calculate what you receive')} <ArrowRight />
          </a>
          <p className="lp-micro">
            {rich('<b>Test mode included.</b> No real money moves until you go live.', { b: (c) => <strong>{c}</strong> })}
          </p>
        </div>
      </div>
    </section>
  );
}

/** Integrate with an AI assistant: the llms.txt of the documentation, copyable. */
function AiSplit() {
  const url = useMemo(() => `${window.location.origin}/llms.txt`, []);
  return (
    <section className="lp-section" aria-labelledby="lp-ai-title">
      <div className="lp-wrap lp-split" data-reveal>
        <figure className="rv" style={{ margin: 0 }}>
          <div className="lp-panel">
            <div className="lp-phone" aria-hidden="true">
              <div className="lp-phone-bar">
                <span>9:41</span>
                <i />
              </div>
              <div className="lp-bubble">{url}</div>
              <p className="lp-reply">{t('Done. I read the Cash.ew documentation and I can start the integration.')}</p>
              <span className="lp-spark">✳</span>
            </div>
          </div>
          <figcaption className="lp-panel-cap">{t('Works with any assistant that can read a link.')}</figcaption>
        </figure>
        <div className="lp-split-copy">
          <h2 id="lp-ai-title" className="lp-h2 rv">
            {rich('<e>Integrate</e> the way you build.', { e: (c) => <em>{c}</em> })}
          </h2>
          <p className="lp-body rv" style={{ ['--i' as string]: 1 }}>
            {t(
              'Code, vibe-code or no-code, it works. The documentation has examples in cURL, Node.js, Python, PHP and Go, and an llms.txt your AI assistant can read. Paste the link below into your assistant and ask it to integrate for you.',
            )}
          </p>
          <div className="rv" style={{ ['--i' as string]: 2 }}>
            <CopyField value={url} />
          </div>
          <div className="lp-actions rv" style={{ ['--i' as string]: 3 }}>
            <a className="lp-btn lp-btn--primary" href={DOC('use-with-ai')}>
              {t('Integrate with AI')} <ArrowRight />
            </a>
            <a className="lp-btn lp-btn--ghost" href="/docs">
              {t('View documentation')} <ArrowRight />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The dashboard, cropped on the right. */
function PanelSplit() {
  return (
    <section className="lp-section" aria-labelledby="lp-panel-title" style={{ paddingTop: 0 }}>
      <div className="lp-wrap lp-split lp-split--reverse" data-reveal>
        <div className="lp-split-copy">
          <h2 id="lp-panel-title" className="lp-h2 rv">
            {rich('A dashboard that speaks <e>your language</e>.', { e: (c) => <em>{c}</em> })}
          </h2>
          <p className="lp-body rv" style={{ ['--i' as string]: 1 }}>
            {t(
              'See volume, balances, approval rates and every payment by currency and method, instead of a list of transactions to export. Switch between English and Portuguese whenever you want.',
            )}
          </p>
          <div className="lp-actions rv" style={{ ['--i' as string]: 2 }}>
            <a className="lp-btn lp-btn--primary" href="/signup">
              {t('Create account')}
            </a>
          </div>
          <p className="lp-micro rv" style={{ ['--i' as string]: 3 }}>
            {rich('<b>Test mode included.</b> No real money moves until you go live.', { b: (c) => <strong>{c}</strong> })}
          </p>
        </div>
        <figure className="lp-panel rv" style={{ margin: 0 }} aria-label={t('A picture of the dashboard, with example data')}>
          <div className="lp-crop">
            <DashboardMock />
          </div>
        </figure>
      </div>
    </section>
  );
}

/** Everything under the hero: one chunk, loaded while the first screen is already on. */
export default function Sections() {
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  return (
    <div ref={root}>
      <MethodsStrip />
      <Statement />
      <AiSplit />
      <PanelSplit />
      <Calculator />
      <Closing />
    </div>
  );
}
