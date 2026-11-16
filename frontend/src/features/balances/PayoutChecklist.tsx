import { useId } from 'react';
import type { PayoutReadinessDto } from '@cashew/shared';
import { Button, Icon, LinkButton, Skeleton } from '../../components/ui';
import { t } from '../../i18n';
import { useAccess } from '../../lib/access';
import { leadWallet, requirementFix, requirementLabel } from './payoutRequirements';

export interface PayoutChecklistProps {
  readiness: PayoutReadinessDto | undefined;
  loading?: boolean;
  /** The readiness request failed: the dialog stays usable (the server re-checks everything on submit). */
  failed?: boolean;
  onRetry?: () => void;
}

/** "Identity verified / Two-step verification is on / Approved wallet" for a LIVE withdrawal; every unmet line says exactly where to fix it. */
export function PayoutChecklist({ readiness, loading, failed, onRetry }: PayoutChecklistProps) {
  const base = useId();
  const mayVerify = useAccess().can('verification:manage'); // the verification belongs to people whose role includes it: others see the line, not a dead link
  const titleId = `${base}-title`;
  const items = readiness?.requirements.filter((r) => r.required) ?? [];
  const allMet = items.length > 0 && items.every((r) => r.met);
  const accounts = readiness?.payoutAccounts;
  const lead = leadWallet(accounts);

  return (
    <section className="payout-req" aria-labelledby={titleId} aria-busy={loading || undefined}>
      <h3 id={titleId} className="payout-req-title">
        {allMet ? t('Ready for a live withdrawal') : t('Before you can withdraw in live mode')}
      </h3>
      {loading && (
        <div className="stack stack-2" aria-label={t('Checking your withdrawal requirements')}>
          <Skeleton height={14} width="70%" />
          <Skeleton height={14} width="55%" />
          <Skeleton height={14} width="65%" />
        </div>
      )}
      {failed && (
        <div className="payout-req-failed" role="status">
          <span>{t('We could not check your withdrawal requirements. You can still try the withdrawal.')}</span>
          {onRetry && (
            <Button size="sm" onClick={onRetry}>
              {t('Check again')}
            </Button>
          )}
        </div>
      )}
      {!loading && !failed && (
        <ul className="payout-req-list" aria-label={t('Live withdrawal requirements')}>
          {items.map((r) => {
            const textId = `${base}-${r.id}`;
            const fix = requirementFix(r.id, accounts);
            return (
              <li key={r.id} className="payout-req-item" data-met={r.met}>
                <Icon name={r.met ? 'success' : 'alert'} size={16} className={r.met ? 'req-ok' : 'req-open'} />
                <span id={textId} className="payout-req-text">
                  <span className="sr-only">{r.met ? t('Done: ') : t('Needed: ')}</span>
                  {requirementLabel(r.id, r.met, accounts)}
                  {!r.met && r.id === 'payout_account' && lead?.status === 'rejected' && lead.rejectionReason && (
                    <span className="payout-req-reason">{lead.rejectionReason}</span>
                  )}
                </span>
                {!r.met && (fix.to !== '/onboarding' || mayVerify) && (
                  <LinkButton size="sm" to={fix.to} aria-describedby={textId}>
                    {fix.label}
                  </LinkButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
