import { lazy, Suspense } from 'react';
import { SkipLink } from '../../components/SkipLink';
import { t } from '../../i18n';
import { DashboardMock } from './DashboardMock';
import { LandingFooter } from './LandingFooter';
import { LandingHeader } from './LandingHeader';
import { ArrowRight } from './icons';
import { useDocumentHead } from './useDocumentHead';
import './landing.css';
import './landing-sections.css';
import './landing-dark.css';

/**
 * Everything under the hero is a second chunk: the header and the first screen are drawn first, and this one is already on its way (it starts loading the moment
 * this file runs). Until it arrives the page reserves its room, so nothing below jumps.
 */
const loadSections = () => import('./Sections');
const Sections = lazy(loadSections);
void loadSections();

/**
 * The landing page (`/welcome`, and `/` for people who are not signed in): what Cash.ew does, in plain words. Public, outside the authenticated app, no session
 * and no API call. Every link that leaves it is a plain link (a full page load): the next page starts the app and reads the session as if it had been opened
 * from the address bar (the same rule as `/docs`).
 */
export default function WelcomePage() {
  useDocumentHead({
    title: t('Cash.ew · Accept Pix, card and MB WAY payments'),
    description: t(
      'Accept Pix, cards with Apple Pay and Google Pay, and MB WAY through a hosted checkout and a simple API. Test mode, signed webhooks and payouts in USDT.',
    ),
    canonicalPath: '/welcome',
  });

  return (
    <div className="landing">
      <SkipLink />
      <LandingHeader />
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        <div className="lp-hero">
          <section className="lp-wrap lp-hero-copy" aria-labelledby="landing-title">
            <p className="lp-eyebrow">
              <i aria-hidden="true" />
              {t('Pix, cards and MB WAY in one API')}
            </p>
            <h1 id="landing-title" className="lp-h1" style={{ maxWidth: 940 }}>
              {t('Accept Pix, cards and MB WAY with one integration')}
            </h1>
            <p className="lp-lead">
              {t(
                'Create a payment from your server and send your customer to a hosted checkout. You read the result through a simple API and signed webhooks.',
              )}
            </p>
            <div className="lp-actions">
              <a className="lp-btn lp-btn--primary lp-btn--lg" href="/signup">
                {t('Create account')} <ArrowRight width={22} height={22} />
              </a>
              <a className="lp-btn lp-btn--ghost lp-btn--lg" href="/docs">
                {t('Read the documentation')}
              </a>
            </div>
            <div className="lp-hero-art">
              <DashboardMock />
            </div>
          </section>
        </div>
        <Suspense fallback={<div aria-hidden="true" style={{ minHeight: '120vh' }} />}>
          <Sections />
        </Suspense>
      </main>
      <LandingFooter />
    </div>
  );
}
