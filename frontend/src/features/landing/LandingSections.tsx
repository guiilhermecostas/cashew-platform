import { useRef, type PointerEvent } from 'react';
import { t } from '../../i18n';
import { CodeTabs } from './CodeTabs';
import GlassSurface from './GlassSurface';
import { Highlighted } from './Highlighted';
import { WALLET_CHIPS } from './Showpiece';
import { WEBHOOK_SNIPPET } from './snippets';
import { stagger, useReveal } from './useReveal';
import './LandingSections.css';

/** Moves the glow of a card's border with the mouse: the card under the pointer gets `--mx` and `--my` (a CSS custom property, no re-render). */
function followPointer(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse') return;
  const card = (event.target as HTMLElement).closest<HTMLElement>('.lp-card');
  if (!card) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty('--mx', `${Math.round(event.clientX - box.left)}px`);
  card.style.setProperty('--my', `${Math.round(event.clientY - box.top)}px`);
}

/**
 * Everything under the showpiece, in a chunk of its own (the hero and the first screen load first): how it works, what you get, for developers and
 * the closing call to action. Content is visible without JavaScript; `useReveal` only adds the entrance for what is still below the fold.
 */
export default function LandingSections() {
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);

  const steps = [
    {
      title: t('Create a payment'),
      text: t(
        'Your server calls the API with the amount, the currency and your secret key, and gets back the address of a hosted checkout.',
      ),
    },
    {
      title: t('Send the customer to the checkout'),
      text: t(
        'The customer pays by card, Apple Pay or Google Pay, or approves the payment in the MB WAY app. Card details never pass through your server.',
      ),
    },
    {
      title: t('Read the verified result'),
      text: t(
        'Ask the API for the status or receive a signed webhook. A payment is final when our servers confirm it, not when the browser returns to your site.',
      ),
    },
    {
      title: t('Follow the money'),
      text: t('See payments, refunds and balances in the dashboard, and withdraw your balance in USDT.'),
    },
  ];
  // The presets of the team's permissions (Settings › Team).
  const roles = [t('Analyst'), t('Support'), t('Developer'), t('Finance'), t('Full access')];

  return (
    <div ref={root} className="lp-sections">
      {/* ───────── How it works ───────── */}
      <section className="lp-section lp-how" aria-labelledby="landing-how">
        <div className="lp-head" data-reveal>
          <p className="lp-eyebrow rv" style={stagger(0)}>
            {t('How it works')}
          </p>
          <h2 id="landing-how" className="rv" style={stagger(1)}>
            {t('From one API call to a confirmed payment')}
          </h2>
          <p className="lp-lead rv" style={stagger(2)}>
            {t('Your server talks to the API. Cash.ew takes care of the checkout, the card and the confirmation.')}
          </p>
        </div>
        <ol className="lp-steps" role="list" data-reveal>
          {steps.map((s, i) => (
            <li key={s.title} className="lp-step rv" style={stagger(i)}>
              <span className="lp-step-num" aria-hidden="true">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ───────── What you get ───────── */}
      <section className="lp-section lp-what" aria-labelledby="landing-what">
        <div className="lp-head" data-reveal>
          <p className="lp-eyebrow rv" style={stagger(0)}>
            {t('What you get')}
          </p>
          <h2 id="landing-what" className="rv" style={stagger(1)}>
            {t('Everything behind a payment, in one place')}
          </h2>
          <p className="lp-lead rv" style={stagger(2)}>
            {t('Cards and MB WAY, webhooks, a test mode, and the tools to run an account with a team.')}
          </p>
        </div>
        <ul className="lp-bento" role="list" data-reveal onPointerMove={followPointer}>
          <li className="lp-card lp-card--checkout rv" style={stagger(0)}>
            <p className="lp-tag">{t('Checkout')}</p>
            <h3>{t('Hosted checkout')}</h3>
            <p>{t('One page for cards, with Apple Pay and Google Pay where the customer’s browser and wallet support them.')}</p>
            <div className="lp-chips">
              <span className="lp-chip lp-chip--on">{t('Card')}</span>
              {WALLET_CHIPS.map((name) => (
                <span key={name} className="lp-chip">
                  {name}
                </span>
              ))}
            </div>
            <p className="lp-url" aria-hidden="true">
              <span>checkoutUrl</span> https://api.example.com/pay/pay_Qm3nT7vB1xK5aZ9cR2dEfG
            </p>
            <ul className="lp-points" role="list">
              <li>{t('Card details never pass through your server.')}</li>
              <li>{t('You send the customer to the checkout address you get back.')}</li>
              <li>{t('A payment is final when our servers confirm it.')}</li>
            </ul>
          </li>
          <li className="lp-card lp-card--webhooks rv" style={stagger(1)}>
            <p className="lp-tag">{t('Events')}</p>
            <h3>{t('Signed webhooks')}</h3>
            <p>
              {t(
                'Every event is signed and sent again when your server does not answer. You choose how many attempts and how long to wait.',
              )}
            </p>
            <pre className="lp-snippet" tabIndex={0} role="group" aria-label={t('Headers and body of a signed webhook')}>
              <code>
                <Highlighted code={WEBHOOK_SNIPPET} />
              </code>
            </pre>
          </li>
          <li className="lp-card rv" style={stagger(2)}>
            <p className="lp-tag">{t('Portugal')}</p>
            <h3>{t('MB WAY')}</h3>
            <p>{t('Customers in Portugal pay in euros by approving the payment in the MB WAY app.')}</p>
          </li>
          <li className="lp-card rv" style={stagger(3)}>
            <p className="lp-tag">{t('Test keys')}</p>
            <h3>{t('Test mode')}</h3>
            <p>{t('Try the whole flow with test keys and simulated payments before you go live.')}</p>
          </li>
          <li className="lp-card rv" style={stagger(4)}>
            <p className="lp-tag">USDT</p>
            <h3>{t('Payouts in USDT')}</h3>
            <p>{t('Withdraw your balance to a USDT wallet that our staff has reviewed.')}</p>
          </li>
          <li className="lp-card lp-card--team rv" style={stagger(5)}>
            <p className="lp-tag">{t('Roles')}</p>
            <h3>{t('Team access by role')}</h3>
            <p>{t('Invite colleagues with their own sign-in and give each one only the permissions they need.')}</p>
            <div className="lp-chips">
              {roles.map((name) => (
                <span key={name} className="lp-chip">
                  {name}
                </span>
              ))}
            </div>
          </li>
          <li className="lp-card rv" style={stagger(6)}>
            <p className="lp-tag">{t('Live mode')}</p>
            <h3>{t('Identity verification')}</h3>
            <p>{t('Live mode opens once your identity has been verified and reviewed by our staff.')}</p>
          </li>
          <li className="lp-card rv" style={stagger(7)}>
            <p className="lp-tag">{t('Records')}</p>
            <h3>{t('Audit trail')}</h3>
            <p>{t('Important actions are recorded under the name of the person who took them, in a log that cannot be edited.')}</p>
          </li>
        </ul>
      </section>

      {/* ───────── For developers ───────── */}
      <section className="lp-section lp-dev" aria-labelledby="landing-dev">
        <div className="lp-dev-grid" data-reveal>
          <div className="lp-dev-copy">
            <p className="lp-eyebrow rv" style={stagger(0)}>
              {t('For developers')}
            </p>
            <h2 id="landing-dev" className="rv" style={stagger(1)}>
              {t('Start with one request')}
            </h2>
            <p className="lp-lead rv" style={stagger(2)}>
              {t(
                'A REST API with secret keys and idempotent requests. The documentation and three example projects, card, card with Apple Pay and Google Pay, and MB WAY, are open without an account.',
              )}
            </p>
            <ul className="lp-points rv" role="list" style={stagger(3)}>
              <li>{t('Test and live secret keys')}</li>
              <li>{t('Safe retries with the Idempotency-Key header')}</li>
              <li>{t('Signed webhooks with automatic retries')}</li>
            </ul>
            <div className="lp-actions rv" style={stagger(4)}>
              <a className="btn btn-primary btn-lg" href="/docs">
                {t('Read the documentation')}
              </a>
              <a className="btn btn-lg" href="/docs?tab=example">
                {t('Open the example project')}
              </a>
            </div>
          </div>
          <div className="rv" style={stagger(2)}>
            <CodeTabs />
          </div>
        </div>
      </section>

      {/* ───────── Closing call to action ───────── */}
      <section className="lp-section lp-cta" aria-labelledby="landing-cta">
        <div className="lp-cta-glow" aria-hidden="true" />
        {/* Frosted glass (no refraction): the bending glass of the header is an SVG backdrop filter, which on a band this wide made scrolling drop frames */}
        <GlassSurface className="lp-cta-glass" width="100%" height="auto" borderRadius={32} refraction={false} saturation={1.2}>
          <div className="lp-cta-inner" data-reveal>
            <h2 id="landing-cta" className="rv" style={stagger(0)}>
              {t('Try a payment in test mode')}
            </h2>
            <p className="rv" style={stagger(1)}>
              {t('Create an account and run the whole flow with simulated payments. Nothing is charged in test mode.')}
            </p>
            <div className="lp-actions rv" style={stagger(2)}>
              <a className="btn btn-primary btn-lg lp-btn-glow" href="/signup">
                {t('Create account')}
              </a>
              <a className="btn btn-lg" href="/login">
                {t('Sign in')}
              </a>
            </div>
          </div>
        </GlassSurface>
      </section>
    </div>
  );
}
