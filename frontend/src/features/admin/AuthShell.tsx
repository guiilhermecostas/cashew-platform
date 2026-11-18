import type { ReactNode } from 'react';
import { Brand } from '../../components/Brand';
import { SkipLink } from '../../components/SkipLink';
import { Badge } from '../../components/ui';
import { t } from '../../i18n';
import { StaffShowcase } from './StaffShowcase';

/**
 * The staff sign-in screens: the same split layout as the merchant sign-in (form first in the DOM, so keyboard users reach it before anything
 * else; the showcase panel only on large screens), with the console label above the form.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <SkipLink />
      <main id="main" className="auth-main" tabIndex={-1}>
        <div className="auth-brand">
          <Brand size={34} />
        </div>
        <div className="adm-auth-label">
          <Badge tone="brand">{t('Staff console')}</Badge>
        </div>
        {children}
        <p className="adm-auth-note muted small">{t('Authorised staff only. Sign-in attempts are recorded.')}</p>
      </main>
      <aside className="auth-side" aria-label={t('About the staff console')}>
        <div className="auth-panel">
          <StaffShowcase />
        </div>
      </aside>
    </div>
  );
}

/** The card of a sign-in screen (same look as the merchant sign-in card). */
export function StaffCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="auth-card">
      <div className="stack stack-3">
        <h1>{title}</h1>
        {subtitle && <p className="muted auth-sub">{subtitle}</p>}
      </div>
      {children}
      {footer && <div className="auth-foot">{footer}</div>}
    </div>
  );
}
