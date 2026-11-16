import type { ReactNode } from 'react';
import { EmptyState } from './ui';
import { useAccess, type Need } from '../lib/access';
import { msg, t } from '../i18n';

/** A page the person's role does not include: plain words, no icon, and no request is ever made for it. */
export function NoAccess({ what = msg('this page') }: { what?: string }) {
  return (
    <div role="status">
      <EmptyState
        icon={null}
        title={t('You do not have access to this page')}
        description={t('Your role does not include {what}. Ask the account owner if you need it.', { what: t(what) })}
      />
    </div>
  );
}

/** Shows its children only to someone who holds the permission (or one of a list); otherwise the plain "no access" page. */
export function RequirePermission({ need, what, children }: { need: Need; what?: string; children: ReactNode }) {
  const { can } = useAccess();
  return can(need) ? <>{children}</> : <NoAccess {...(what ? { what } : {})} />;
}
