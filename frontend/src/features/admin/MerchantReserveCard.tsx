import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { RESERVE_LIMITS } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader, Input, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { money } from '../../lib/format';
import { merchantReserveKey, saveReserveTerms, useMerchantReserve } from './api';
import { KeyValues, StaffActionDialog } from './components';
import { ReserveLockDialog } from './ReserveLockDialog';
import { ReserveReleaseDialog, type ReleaseTarget } from './ReserveReleaseDialog';
import { bpsToPercentText, formatPercent, parseHoldDays, parsePercentToBps } from './reserveLabels';
import { useStaff } from './session';

/**
 * A merchant's reserve (ADR-0030): the percentage of each live sale that is held back (0 % unless set here), for how many days, what is held now
 * and what was released. Reading needs `reserves:read`. Changing the terms needs `reserves:manage` and the step-up; releasing and locking need a fresh
 * authenticator code in the request. The terms apply to FUTURE sales: what is held keeps the terms of its sale.
 */
export function MerchantReserveCard({ accountId, merchantName }: { accountId: string; merchantName: string }) {
  const { can } = useStaff();
  const manage = can('reserves:manage');
  const qc = useQueryClient();
  const q = useMerchantReserve(accountId);
  const [editing, setEditing] = useState(false);
  const [percent, setPercent] = useState('');
  const [days, setDays] = useState('');
  const [errors, setErrors] = useState<{ percent?: string; days?: string }>({});
  const [releasing, setReleasing] = useState<ReleaseTarget | null>(null);
  const [locking, setLocking] = useState(false);
  // A ref, not state: the dialog validates and runs in the same tick, so `run` must see the body `review` just built.
  const body = useRef<{ percentBps: number; holdDays: number } | null>(null);

  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load the reserve" />;
  const r = q.data;
  const locked = !!r?.terms.lockedAt;

  const open = () => {
    if (!r) return;
    setPercent(bpsToPercentText(r.terms.percentBps));
    setDays(String(r.terms.holdDays));
    setErrors({});
    setEditing(true);
  };
  const review = () => {
    const bps = parsePercentToBps(percent);
    const d = parseHoldDays(days);
    const e: { percent?: string; days?: string } = {};
    if (bps === null) e.percent = 'Enter a percentage from 0 to 100, with at most two decimals (for example 10 or 12.5)';
    if (d === null) e.days = `Enter a whole number of days from ${RESERVE_LIMITS.minHoldDays} to ${RESERVE_LIMITS.maxHoldDays}`;
    setErrors(e);
    if (bps === null || d === null) return false;
    body.current = { percentBps: bps, holdDays: d };
    return true;
  };

  return (
    <Card>
      <CardHeader
        title="Reserve terms"
        subtitle="A percentage of each live sale, held back after the standard fees. 0 % unless it is set here."
        {...(r
          ? {
              actions: (
                <span className="row wrap" style={{ gap: 8 }}>
                  {can('reserves:read') && <Link to={`/admin/reserves?accountId=${encodeURIComponent(accountId)}`}>View reserves</Link>}
                  {manage && (
                    <Button size="sm" onClick={open}>
                      Edit terms
                    </Button>
                  )}
                </span>
              ),
            }
          : {})}
      />
      <CardBody>
        {!r ? (
          <Skeleton height={100} />
        ) : (
          <div className="stack stack-3">
            <KeyValues
              items={[
                {
                  label: 'Held back from each sale',
                  value: (
                    <>
                      {formatPercent(r.terms.percentBps)}{' '}
                      {r.terms.percentBps === 0 ? <Badge tone="neutral">No reserve</Badge> : <Badge tone="brand">Custom</Badge>}
                    </>
                  ),
                },
                { label: 'Held for', value: `${r.terms.holdDays} ${r.terms.holdDays === 1 ? 'day' : 'days'}` },
                ...(locked ? [{ label: 'Locked', value: <Badge tone="bad">Locked permanently</Badge> }] : []),
                ...(locked && r.terms.lockReason ? [{ label: 'Reason', value: r.terms.lockReason }] : []),
                {
                  label: 'Held now',
                  value: r.held.length ? (
                    <span data-testid="reserve-held">
                      {r.held.map((h) => `${money(h.held, h.currency)} ${h.currency} (${h.reserves})`).join(' · ')}
                    </span>
                  ) : null,
                },
                {
                  label: 'Released so far',
                  value: r.released.length ? r.released.map((x) => `${money(x.released, x.currency)} ${x.currency}`).join(' · ') : null,
                },
              ]}
            />
            <p className="muted small">New terms apply to future sales. What is already held keeps the terms of its sale.</p>
            {manage && !locked && (
              <div className="row wrap" style={{ gap: 8 }}>
                {r.held.length > 0 && (
                  <Button onClick={() => setReleasing({ kind: 'merchant', accountId, name: merchantName, held: r.held })}>
                    Release held funds
                  </Button>
                )}
                <Button variant="danger" onClick={() => setLocking(true)}>
                  Lock permanently
                </Button>
              </div>
            )}
          </div>
        )}
      </CardBody>
      <StaffActionDialog
        open={editing}
        onClose={() => setEditing(false)}
        title="Change this merchant’s reserve"
        description="It applies to sales from now on. What is already held keeps the terms of its sale."
        confirmLabel="Save reserve"
        successTitle="Reserve terms saved"
        validate={review}
        run={async () => {
          const saved = await saveReserveTerms(accountId, body.current!);
          qc.setQueryData(merchantReserveKey(accountId), saved);
        }}
      >
        <div className="stack">
          <Input
            data-autofocus=""
            label="Percent of each sale (%)"
            name="percent"
            value={percent}
            onChange={(e) => {
              setPercent(e.target.value);
              setErrors((x) => ({ ...x, percent: undefined }));
            }}
            error={errors.percent}
            hint="Of the ticket, after the standard fees: 10 on a $100.00 sale holds back $10.00. 0 means no reserve."
            inputMode="decimal"
            autoComplete="off"
          />
          <Input
            label="Hold for (days)"
            name="days"
            value={days}
            onChange={(e) => {
              setDays(e.target.value);
              setErrors((x) => ({ ...x, days: undefined }));
            }}
            error={errors.days}
            hint={`Released after this many days. At most ${RESERVE_LIMITS.maxHoldDays}.`}
            inputMode="numeric"
            autoComplete="off"
          />
        </div>
      </StaffActionDialog>
      <ReserveReleaseDialog target={releasing} onClose={() => setReleasing(null)} />
      <ReserveLockDialog accountId={accountId} merchantName={merchantName} open={locking} onClose={() => setLocking(false)} />
    </Card>
  );
}
