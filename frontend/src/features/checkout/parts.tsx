import { type ReactNode } from 'react';
import type { CheckoutPublicDto } from '@cashew/shared';
import { Banner, Icon } from '../../components/ui';
import { money } from '../../lib/format';
import { t } from '../../i18n';

export function CheckoutCard({ children, test }: { children: ReactNode; test?: boolean }) {
  return (
    <div className="checkout-card">
      {test && <Banner tone="warn" title={t('Test mode — no real money moves')} />}
      {children}
    </div>
  );
}

export function Notice({
  icon,
  title,
  body,
  action,
}: {
  icon: 'alert' | 'success' | 'info';
  title: string;
  body: ReactNode;
  action?: ReactNode;
}) {
  return (
    <CheckoutCard>
      <div className="checkout-notice">
        <div className={`checkout-badge checkout-badge-${icon === 'success' ? 'good' : icon === 'alert' ? 'bad' : 'neutral'}`}>
          <Icon name={icon} size={22} />
        </div>
        <h1>{title}</h1>
        <p className="muted">{body}</p>
        {action}
      </div>
    </CheckoutCard>
  );
}

export function Summary({ c }: { c: CheckoutPublicDto }) {
  return (
    <header className="checkout-summary">
      <p className="checkout-merchant">{c.merchantName}</p>
      <h1 className="checkout-amount num">
        {money(c.amount, c.currency)} <span className="checkout-cur">{c.currency}</span>
      </h1>
      {c.description && <p className="checkout-desc">{c.description}</p>}
    </header>
  );
}
