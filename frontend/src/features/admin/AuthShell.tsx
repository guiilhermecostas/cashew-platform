import type { ReactNode } from 'react';
import { Brand } from '../../components/Brand';
import { SkipLink } from '../../components/SkipLink';
import { Badge } from '../../components/ui';

/** Plain centred page for the staff sign-in screens: no marketing panel, just the brand, the console label and the form. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="adm-auth">
      <SkipLink />
      <main id="main" className="adm-auth-main" tabIndex={-1}>
        <div className="auth-brand">
          <Brand size={34} />
        </div>
        <div className="adm-auth-label">
          <Badge tone="brand">Staff console</Badge>
        </div>
        {children}
        <p className="adm-auth-note muted small">Authorised staff only. Sign-in attempts are recorded.</p>
      </main>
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
