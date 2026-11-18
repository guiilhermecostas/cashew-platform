import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { LEGAL_PATHS } from '@cashew/shared';
import { Brand } from '../components/Brand';
import { SkipLink } from '../components/SkipLink';
import { Icon } from '../components/ui';
import { AuthShowcase } from './AuthShowcase';
import { LanguageSelect } from '../components/LanguageSelect';
import { t } from '../i18n';

/**
 * Split screen. Right: the Cash.ew brand, then the form of the current auth page (first in the DOM, so keyboard users reach the
 * form before anything else). Left: a rounded panel with a photograph (large screens only; decorative, see AuthShowcase).
 */
export function AuthLayout() {
  return (
    <div className="auth">
      <SkipLink />
      <main id="main" className="auth-main" tabIndex={-1}>
        <div className="auth-lang">
          <LanguageSelect />
        </div>
        <div className="auth-brand">
          <Brand size={34} />
        </div>
        <Outlet />
        <nav className="auth-legal" aria-label={t('Legal')}>
          <Link to="/docs">{t('Documentation')}</Link>
          <Link to={LEGAL_PATHS.terms}>{t('Terms')}</Link>
          <Link to={LEGAL_PATHS.privacy}>{t('Privacy')}</Link>
        </nav>
      </main>
      <aside className="auth-side" aria-hidden="true">
        <div className="auth-panel">
          <AuthShowcase />
        </div>
      </aside>
    </div>
  );
}

/** Standard card used by every auth page: heading, optional subtitle, content, optional footer link row. */
export function AuthCard({
  title,
  subtitle,
  children,
  footer,
  icon,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  icon?: 'mail' | 'lock' | 'shield' | 'success';
}) {
  return (
    <div className="auth-card">
      <div className="stack stack-3">
        {icon && (
          <div className="empty-icon" style={{ margin: 0 }}>
            <Icon name={icon} />
          </div>
        )}
        <h1>{title}</h1>
        {subtitle && <p className="muted auth-sub">{subtitle}</p>}
      </div>
      {children}
      {footer && <div className="auth-foot">{footer}</div>}
    </div>
  );
}
