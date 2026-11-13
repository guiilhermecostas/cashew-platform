import { useId } from 'react';
import type { Currency, PayoutReadinessDto } from '@cashew/shared';
import { Button, Icon, LinkButton, Skeleton } from '../../components/ui';
import { requirementFix, requirementLabel } from './payoutRequirements';

export interface PayoutChecklistProps {
  readiness: PayoutReadinessDto | undefined;
  currency: Currency;
  loading?: boolean;
  /** The readiness request failed: the dialog stays usable (the server re-checks everything on submit). */
  failed?: boolean;
  onRetry?: () => void;
}

/** "Identity verified / Two-step verification is on / USD bank account" for a LIVE payout; every unmet line says exactly where to fix it. */
export function PayoutChecklist({ readiness, currency, loading, failed, onRetry }: PayoutChecklistProps) {
  const base = useId();
  const titleId = `${base}-title`;
  const items = readiness?.requirements.filter((r) => r.required) ?? [];
  const allMet = items.length > 0 && items.every((r) => r.met);

  return (
    <section className="payout-req" aria-labelledby={titleId} aria-busy={loading || undefined}>
      <h3 id={titleId} className="payout-req-title">
        {allMet ? 'Ready for a live payout' : 'Before you can send a live payout'}
      </h3>
      {loading && (
        <div className="stack stack-2" aria-label="Checking your payout requirements">
          <Skeleton height={14} width="70%" />
          <Skeleton height={14} width="55%" />
          <Skeleton height={14} width="65%" />
        </div>
      )}
      {failed && (
        <div className="payout-req-failed" role="status">
          <span>We could not check your payout requirements. You can still try the payout.</span>
          {onRetry && (
            <Button size="sm" onClick={onRetry}>
              Check again
            </Button>
          )}
        </div>
      )}
      {!loading && !failed && (
        <ul className="payout-req-list" aria-label="Live payout requirements">
          {items.map((r) => {
            const textId = `${base}-${r.id}`;
            const bank = r.id === 'bank_account' ? readiness?.bankAccount : undefined;
            const fix = requirementFix(r.id, bank);
            return (
              <li key={r.id} className="payout-req-item" data-met={r.met}>
                <Icon name={r.met ? 'success' : 'alert'} size={16} className={r.met ? 'req-ok' : 'req-open'} />
                <span id={textId} className="payout-req-text">
                  <span className="sr-only">{r.met ? 'Done: ' : 'Needed: '}</span>
                  {requirementLabel(r.id, r.met, currency, bank)}
                  {!r.met && bank?.status === 'rejected' && bank.rejectionReason && (
                    <span className="payout-req-reason">{bank.rejectionReason}</span>
                  )}
                </span>
                {!r.met && (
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
