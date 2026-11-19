import { lazy, Suspense } from 'react';
import { LEGAL_PATHS } from '@cashew/shared';
import { Brand } from '../../components/Brand';
import { LanguageSelect } from '../../components/LanguageSelect';
import { SkipLink } from '../../components/SkipLink';
import { t } from '../../i18n';
import { useMediaQuery } from '../../lib/hooks';
import GlassSurface from './GlassSurface';
import { GradientASCII } from './GradientASCII';
import { HEADER_GLASS } from './headerGlass';
import { Showpiece } from './Showpiece';
import { useDocumentHead } from './useDocumentHead';
import './WelcomePage.css';

/** The ASCII horizon in orange and yellow. Fixed, like the rest of the hero's palette (it is dark in both themes). */
const HERO_COLORS = ['#f97316', '#eab308', '#eab308', '#f97316'] as const;
const HERO_CHARACTERS = ' =+xX0S8#@';
/** Phones: bigger cells and a pixel ratio of 1 keep the animation smooth (the field and the glyph pass cost grows with the pixels). */
const COMPACT_QUERY = '(max-width: 640px)';

/**
 * Everything under the showpiece is a second chunk: the hero and the first screen are drawn first, and this one is already on its way (it starts loading
 * the moment this file runs). Until it arrives the page reserves its room, so nothing below jumps.
 */
const loadSections = () => import('./LandingSections');
const LandingSections = lazy(loadSections);
void loadSections();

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

        <div className="landing-below">
          <Showpiece />
          <Suspense fallback={<div className="lp-placeholder" aria-hidden="true" />}>
            <LandingSections />
          </Suspense>
        </div>
      </main>

      <footer className="lp-foot">
        <div className="lp-foot-inner">
          <div className="lp-foot-brand">
            <Brand size={28} />
            <p>{t('Card and MB WAY payments through a hosted checkout and a simple API.')}</p>
            <LanguageSelect />
          </div>
          <nav className="lp-foot-nav" aria-label={t('Footer')}>
            <div>
              <p className="lp-foot-label" id="landing-foot-product">
                {t('Product')}
              </p>
              <ul role="list" aria-labelledby="landing-foot-product">
                <li>
                  <a href="/docs">{t('Documentation')}</a>
                </li>
                <li>
                  <a href="/docs?tab=example">{t('Example project')}</a>
                </li>
              </ul>
            </div>
            <div>
              <p className="lp-foot-label" id="landing-foot-legal">
                {t('Legal')}
              </p>
              <ul role="list" aria-labelledby="landing-foot-legal">
                <li>
                  <a href={LEGAL_PATHS.terms}>{t('Terms of Service')}</a>
                </li>
                <li>
                  <a href={LEGAL_PATHS.privacy}>{t('Privacy Policy')}</a>
                </li>
              </ul>
            </div>
            <div>
              <p className="lp-foot-label" id="landing-foot-account">
                {t('Account')}
              </p>
              <ul role="list" aria-labelledby="landing-foot-account">
                <li>
                  <a href="/login">{t('Sign in')}</a>
                </li>
                <li>
                  <a href="/signup">{t('Create account')}</a>
                </li>
              </ul>
            </div>
          </nav>
          <small className="lp-foot-copy">{t('© {year} Cash.ew', { year: String(new Date().getFullYear()) })}</small>
        </div>
      </footer>
    </div>
  );
}
