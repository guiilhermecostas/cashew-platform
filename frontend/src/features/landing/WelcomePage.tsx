import { LEGAL_PATHS } from '@cashew/shared';
import { Brand } from '../../components/Brand';
import { LanguageSelect } from '../../components/LanguageSelect';
import { SkipLink } from '../../components/SkipLink';
import { t } from '../../i18n';
import { useMediaQuery } from '../../lib/hooks';
import GlassSurface from './GlassSurface';
import { GradientASCII } from './GradientASCII';
import { HEADER_GLASS } from './headerGlass';
import { useDocumentHead } from './useDocumentHead';
import './WelcomePage.css';

/** The ASCII horizon in orange and yellow. Fixed, like the rest of the hero's palette (it is dark in both themes). */
const HERO_COLORS = ['#f97316', '#eab308', '#eab308', '#f97316'] as const;
const HERO_CHARACTERS = ' =+xX0S8#@';
/** Phones: bigger cells and a pixel ratio of 1 keep the animation smooth (the field and the glyph pass cost grows with the pixels). */
const COMPACT_QUERY = '(max-width: 640px)';

/**
 * The landing page (`/welcome`, and `/` for people who are not signed in): what Cash.ew does, in plain words. Public, outside the authenticated app, no session
 * and no API call. Every link that leaves it is a plain link (a full page load): the next page starts the app and reads the session as if it had been opened
 * from the address bar (the same rule as `/docs`).
 */
export default function WelcomePage() {
  const compact = useMediaQuery(COMPACT_QUERY);
  useDocumentHead({
    title: t('Cash.ew · Accept card and MB WAY payments'),
    description: t(
      'Accept card payments, with Apple Pay and Google Pay, and MB WAY through a hosted checkout and a simple API. Test mode, signed webhooks and payouts in USDT.',
    ),
    canonicalPath: '/welcome',
  });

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

  const features = [
    {
      title: t('Hosted checkout'),
      text: t('One page for cards, with Apple Pay and Google Pay where the customer’s browser and wallet support them.'),
    },
    {
      title: t('MB WAY'),
      text: t('Customers in Portugal pay in euros by approving the payment in the MB WAY app.'),
    },
    {
      title: t('Signed webhooks'),
      text: t('Every event is signed and sent again when your server does not answer. You choose how many attempts and how long to wait.'),
    },
    {
      title: t('Test mode'),
      text: t('Try the whole flow with test keys and simulated payments before you go live.'),
    },
    {
      title: t('Payouts in USDT'),
      text: t('Withdraw your balance to a USDT wallet that our staff has reviewed.'),
    },
    {
      title: t('Team access by role'),
      text: t('Invite colleagues with their own sign-in and give each one only the permissions they need.'),
    },
    {
      title: t('Identity verification'),
      text: t('Live mode opens once your identity has been verified and reviewed by our staff.'),
    },
    {
      title: t('Audit trail'),
      text: t('Important actions are recorded under the name of the person who took them, in a log that cannot be edited.'),
    },
  ];

  return (
    <div className="landing">
      <SkipLink />
      <header className="landing-bar">
        {/* A pane of glass over the animation: it bends what is behind it where the browser can (Chromium) and is frosted elsewhere. */}
        <GlassSurface
          className="landing-glass"
          width="100%"
          height="auto"
          borderRadius={HEADER_GLASS.radius}
          distortionScale={HEADER_GLASS.distortion}
          displace={HEADER_GLASS.displace}
          saturation={HEADER_GLASS.saturation}
          backgroundOpacity={HEADER_GLASS.tint}
        >
          <div className="landing-bar-inner">
            <a href="/welcome" className="landing-brand" aria-label={t('Cash.ew home')}>
              <Brand size={28} />
            </a>
            <span className="spacer" />
            <nav className="landing-nav" aria-label={t('Main menu')}>
              <a href="/docs">{t('Documentation')}</a>
              <a href="/login">{t('Sign in')}</a>
              <a className="btn btn-primary btn-sm" href="/signup">
                {t('Create account')}
              </a>
            </nav>
            <LanguageSelect className="landing-lang" />
          </div>
        </GlassSurface>
      </header>

      <main id="main" tabIndex={-1} className="landing-main">
        <section className="landing-hero" aria-labelledby="landing-title">
          {/* Decorative: the animated background (hidden from assistive technology). Its CSS fallback shows without WebGL2. */}
          <GradientASCII
            className="landing-bg"
            colors={HERO_COLORS}
            shape="horizon"
            characters={HERO_CHARACTERS}
            cellSize={compact ? 24 : 18}
            density={0.8}
            dpr={compact ? 1 : 1.5}
          />
          <div className="landing-hero-inner">
            <div className="landing-copy">
              <h1 id="landing-title">{t('Accept card and MB WAY payments with one integration')}</h1>
              <p className="landing-lead">
                {t(
                  'Create a payment from your server and send your customer to a hosted checkout that takes cards, with Apple Pay and Google Pay, and MB WAY. You read the result through a simple API or a signed webhook.',
                )}
              </p>
              <div className="landing-actions">
                <a className="btn btn-primary btn-lg" href="/signup">
                  {t('Create account')}
                </a>
                <a className="btn btn-lg" href="/docs">
                  {t('Read the documentation')}
                </a>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-section" aria-labelledby="landing-how">
          <h2 id="landing-how">{t('How it works')}</h2>
          <ol className="landing-steps" role="list">
            {steps.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="landing-section" aria-labelledby="landing-what">
          <h2 id="landing-what">{t('What you get')}</h2>
          <ul className="landing-features" role="list">
            {features.map((f) => (
              <li key={f.title}>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="landing-section" aria-labelledby="landing-dev">
          <div className="landing-band">
            <div>
              <h2 id="landing-dev">{t('For developers')}</h2>
              <p>
                {t(
                  'A REST API with secret keys and idempotent requests. The documentation and three example projects, card, card with Apple Pay and Google Pay, and MB WAY, are open without an account.',
                )}
              </p>
            </div>
            <div className="landing-band-actions">
              <a className="btn btn-primary" href="/docs">
                {t('Read the documentation')}
              </a>
              <a className="btn" href="/docs?tab=example">
                {t('Open the example project')}
              </a>
            </div>
          </div>
        </section>

        <section className="landing-section landing-closing" aria-labelledby="landing-cta">
          <h2 id="landing-cta">{t('Try a payment in test mode')}</h2>
          <p>{t('Create an account and run the whole flow with simulated payments. Nothing is charged in test mode.')}</p>
          <div className="landing-actions">
            <a className="btn btn-primary btn-lg" href="/signup">
              {t('Create account')}
            </a>
            <a className="btn btn-lg" href="/login">
              {t('Sign in')}
            </a>
          </div>
        </section>
      </main>

      <footer className="landing-foot">
        <div className="landing-foot-inner">
          <nav aria-label={t('Footer')}>
            <a href={LEGAL_PATHS.terms}>{t('Terms of Service')}</a>
            <a href={LEGAL_PATHS.privacy}>{t('Privacy Policy')}</a>
            <a href="/docs">{t('Documentation')}</a>
            <a href="/login">{t('Sign in')}</a>
          </nav>
          <LanguageSelect />
          <small>{t('© {year} Cash.ew', { year: String(new Date().getFullYear()) })}</small>
        </div>
      </footer>
    </div>
  );
}
