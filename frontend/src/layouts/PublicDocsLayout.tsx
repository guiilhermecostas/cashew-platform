import { Outlet } from 'react-router-dom';
import { LEGAL_PATHS } from '@cashew/shared';
import { Brand } from '../components/Brand';
import { LanguageSelect } from '../components/LanguageSelect';
import { SkipLink } from '../components/SkipLink';
import { t } from '../i18n';
import './public-docs.css';

/**
 * Public shell of the documentation (`/docs`): anyone can open it, signed in or not, and share the link. It makes no API call and holds no session, so every link
 * that leaves it is a plain link (a full page load): the next page then starts the app, and reads the session, as if it had been opened from the address bar.
 */
export default function PublicDocsLayout() {
  return (
    <div className="pdocs-shell">
      <SkipLink />
      <header className="pdocs-bar">
        <div className="pdocs-bar-inner">
          <a href="/" className="pdocs-brand" aria-label={t('Cash.ew home')}>
            <Brand size={28} />
          </a>
          <h1 className="pdocs-title">{t('Documentation')}</h1>
          <span className="spacer" />
          <LanguageSelect />
          <a className="btn btn-secondary btn-sm" href="/login">
            {t('Sign in')}
          </a>
        </div>
      </header>
      <main id="main" className="pdocs-main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="pdocs-foot">
        <a href={LEGAL_PATHS.terms}>{t('Terms of Service')}</a>
        <a href={LEGAL_PATHS.privacy}>{t('Privacy Policy')}</a>
      </footer>
    </div>
  );
}
