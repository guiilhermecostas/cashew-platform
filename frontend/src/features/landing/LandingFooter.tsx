import { LEGAL_PATHS, SUPPORT_EMAIL } from '@cashew/shared';
import { LanguageSelect } from '../../components/LanguageSelect';
import { t } from '../../i18n';
import { DOC } from './LandingHeader';
import { LOGO_SRC } from '../../assets/brand';

/** The two-row footer: every link goes to a page that exists (the documentation, the legal pages, the account pages). */
export function LandingFooter() {
  const columns: Array<{ id: string; title: string; links: Array<[string, string]> }> = [
    {
      id: 'accept',
      title: t('Accept payments'),
      links: [
        [t('Pix'), DOC('pix')],
        [t('Cards'), DOC('cards')],
        [t('Apple Pay and Google Pay'), `${DOC('cards')}#wallets`],
        [t('MB WAY'), DOC('mbway')],
        [t('What do you want to accept?'), DOC('accept')],
      ],
    },
    {
      id: 'sell',
      title: t('Sell your way'),
      links: [
        [t('Hosted checkout'), DOC('hosted-checkout')],
        [t('Create a payment'), DOC('create-payment')],
        [t('Refunds'), DOC('refunds')],
        [t('Idempotency'), DOC('idempotency')],
        [t('Retrieve a payment'), DOC('retrieve-payment')],
      ],
    },
    {
      id: 'build',
      title: t('Build'),
      links: [
        [t('Documentation'), '/docs'],
        [t('Use with AI'), DOC('use-with-ai')],
        [t('Webhooks'), DOC('webhooks-overview')],
        [t('Example project'), '/docs?tab=example'],
        [t('Rate limits'), DOC('rate-limits')],
      ],
    },
    {
      id: 'test',
      title: t('Test and launch'),
      links: [
        [t('Test mode'), DOC('test-mode')],
        [t('Going live'), DOC('going-live')],
        [t('Errors'), DOC('errors')],
        [t('Smoke test'), DOC('smoke-test')],
        [t('Pricing'), '#calculator'],
      ],
    },
    {
      id: 'account',
      title: t('Your account'),
      links: [
        [t('Sign in'), '/login'],
        [t('Create account'), '/signup'],
        [t('Balance API'), DOC('balance')],
      ],
    },
    {
      id: 'legal',
      title: t('Support and legal'),
      links: [
        [SUPPORT_EMAIL, `mailto:${SUPPORT_EMAIL}`],
        [t('Terms of Service'), LEGAL_PATHS.terms],
        [t('Privacy Policy'), LEGAL_PATHS.privacy],
      ],
    },
  ];
  return (
    <footer className="lp-foot">
      <div className="lp-wrap">
        <nav className="lp-foot-grid" aria-label={t('Footer')}>
          {columns.map((c) => (
            <div key={c.id}>
              <h2 id={`lp-foot-${c.id}`}>{c.title}</h2>
              <ul role="list" aria-labelledby={`lp-foot-${c.id}`}>
                {c.links.map(([label, href]) => (
                  <li key={href + label}>
                    <a href={href}>{label}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="lp-foot-bar">
          <div className="lp-foot-brand">
            <a href="/welcome" className="lp-brand" aria-label={t('Cash.ew home')}>
              <img src={LOGO_SRC} alt="" width="32" height="32" />
              <span>
                Cash<i>.</i>ew
              </span>
            </a>
            <small>{t('© {year} Cash.ew', { year: String(new Date().getFullYear()) })}</small>
          </div>
          <LanguageSelect />
        </div>
      </div>
    </footer>
  );
}
