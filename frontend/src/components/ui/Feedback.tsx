import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { t } from '../../i18n';

export function EmptyState({
  icon = 'inbox',
  title,
  description,
  action,
}: {
  /** Pass `null` for a text-only empty state. */
  icon?: IconName | null;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon && (
        <div className="empty-icon">
          <Icon name={icon} />
        </div>
      )}
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export type BannerTone = 'info' | 'warn' | 'bad' | 'good';
const ICON: Record<BannerTone, IconName> = { info: 'info', warn: 'warning', bad: 'alert', good: 'success' };

export interface BannerProps {
  tone?: BannerTone;
  title?: ReactNode;
  children?: ReactNode;
  /** Buttons/links shown on the right (wraps below on mobile). */
  actions?: ReactNode;
  onDismiss?: () => void;
  /** Overrides the live-region role. Default: "alert" for tone=bad, otherwise "status". */
  role?: 'alert' | 'status' | 'none';
}
/** Inline message. Use tone="bad" for errors (announced assertively), others are announced politely. */
export function Banner({ tone = 'info', title, children, actions, onDismiss, role }: BannerProps) {
  const r = role ?? (tone === 'bad' ? 'alert' : 'status');
  return (
    <div className={`banner banner-${tone}`} role={r === 'none' ? undefined : r}>
      <Icon name={ICON[tone]} className="banner-icon" />
      <div className="banner-body">
        {title && <div className="banner-title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
      {(actions || onDismiss) && (
        <div className="banner-actions">
          {actions}
          {onDismiss && (
            <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t('Dismiss')} onClick={onDismiss}>
              <Icon name="close" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
