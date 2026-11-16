import { Link, Outlet, useNavigate } from 'react-router-dom';
import { LEGAL_PATHS } from '@cashew/shared';
import { Brand } from '../components/Brand';
import { SkipLink } from '../components/SkipLink';
import { Icon } from '../components/ui';
import '../features/legal/legal.css';
import { LanguageSelect } from '../components/LanguageSelect';
import { t } from '../i18n';

/** Public shell for the legal pages (reachable signed in or out): logo → home, Back, and a readable column. */
export function LegalLayout() {
  const navigate = useNavigate();
  // `idx` > 0 means there is a previous in-app entry; otherwise (new tab) Back goes home.
  const back = () => (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0 ? navigate(-1) : navigate('/'));
  return (
    <div className="legal-shell">
      <SkipLink />
      <header className="legal-bar">
        <div className="legal-bar-inner">
          <Brand to="/" size={28} />
          <span className="spacer" />
          <button type="button" className="link-btn legal-back" onClick={back}>
            <Icon name="arrow" size={16} className="legal-back-icon" /> {t('Back')}
          </button>
          <LanguageSelect />
        </div>
      </header>
      <main id="main" className="legal-main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="legal-foot">
        <Link to={LEGAL_PATHS.terms}>{t('Terms of Service')}</Link>
        <Link to={LEGAL_PATHS.privacy}>{t('Privacy Policy')}</Link>
      </footer>
    </div>
  );
}
