import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PAYOUT_FEE_MAX_USD, PAYOUT_LIMIT_BOUNDS, parseMajorToMinor } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader, Input, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { money } from '../../lib/format';
import { minorToMajor } from '../payments/money';
import { ADMIN_KEY, saveMerchantPayoutTerms, useMerchantPayoutTerms } from './api';
import { KeyValues, StaffActionDialog } from './components';
import { useStaff } from './session';

interface Draft {
  fee: string;
  maxWithdrawal: string;
  maxDaily: string;
}
const blankToNull = (text: string, min: number, max: number, label: string, errors: Record<string, string>, key: string): number | null => {
  if (!text.trim()) return null; // empty = the platform's own value
  const minor = parseMajorToMinor(text);
  if (minor === null || minor < min || minor > max) {
    errors[key] = `${label}: between ${minorToMajor(min)} and ${minorToMajor(max)}, or leave it empty`;
    return null;
  }
  return minor;
};

/**
 * A merchant's OWN withdrawal fee and limits (ADR-0017). Empty = the platform's value. Reading needs `payouts:read`, changing needs
 * `payout_settings:manage` and a fresh authenticator code; each change is audited with its before and after.
 */
export function MerchantPayoutTerms({ accountId }: { accountId: string }) {
  const { can } = useStaff();
  const manage = can('payout_settings:manage');
  const qc = useQueryClient();
  const q = useMerchantPayoutTerms(accountId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({ fee: '', maxWithdrawal: '', maxDaily: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  // A ref, not state: the dialog validates and runs in the same tick, so `run` must see the body `review` just built.
  const body = useRef<{ feeUsd: number | null; maxWithdrawalUsd: number | null; maxDailyUsd: number | null } | null>(null);

  if (q.isError)
    return (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load the withdrawal terms" />
    );
  const t = q.data;
  const line = (v: { overrideUsd: number | null; effectiveUsd: number }) => (
    <>
      {money(v.effectiveUsd, 'USD')} {v.overrideUsd !== null ? <Badge tone="brand">Custom</Badge> : <Badge tone="neutral">Platform</Badge>}
    </>
  );

  const open = () => {
    if (!t) return;
    setDraft({
      fee: t.fee.overrideUsd === null ? '' : minorToMajor(t.fee.overrideUsd),
      maxWithdrawal: t.maxWithdrawal.overrideUsd === null ? '' : minorToMajor(t.maxWithdrawal.overrideUsd),
      maxDaily: t.maxDaily.overrideUsd === null ? '' : minorToMajor(t.maxDaily.overrideUsd),
    });
    setErrors({});
    setEditing(true);
  };
  const review = () => {
    const e: Record<string, string> = {};
    const next = {
      feeUsd: blankToNull(draft.fee, 0, PAYOUT_FEE_MAX_USD, 'The fee', e, 'fee'),
      maxWithdrawalUsd: blankToNull(
        draft.maxWithdrawal,
        PAYOUT_LIMIT_BOUNDS.min,
        PAYOUT_LIMIT_BOUNDS.max,
        'The limit of one withdrawal',
        e,
        'maxWithdrawal',
      ),
      maxDailyUsd: blankToNull(draft.maxDaily, PAYOUT_LIMIT_BOUNDS.min, PAYOUT_LIMIT_BOUNDS.max, 'The daily limit', e, 'maxDaily'),
    };
    setErrors(e);
    if (Object.keys(e).length) return false;
    body.current = next;
    return true;
  };
  const input = (k: keyof Draft, label: string, platform: number | undefined) => (
    <Input
      label={label}
      name={k}
      value={draft[k]}
      onChange={(e) => {
        setDraft((d) => ({ ...d, [k]: e.target.value }));
        setErrors((x) => ({ ...x, [k]: '' }));
      }}
      error={errors[k] || undefined}
      hint={platform === undefined ? 'Empty = the platform’s value.' : `Empty = the platform’s value (${money(platform, 'USD')}).`}
      autoComplete="off"
      inputMode="decimal"
      placeholder="Platform"
    />
  );

  return (
    <Card>
      <CardHeader
        title="Withdrawal terms"
        subtitle="This merchant’s own fee and limits. Anything left empty follows the platform’s settings."
        {...(manage && t
          ? {
              actions: (
                <Button size="sm" onClick={open}>
                  Edit
                </Button>
              ),
            }
          : {})}
      />
      <CardBody>
        {!t ? (
          <Skeleton height={80} />
        ) : (
          <KeyValues
            items={[
              { label: 'Fee per withdrawal', value: line(t.fee) },
              { label: 'One withdrawal, at most', value: line(t.maxWithdrawal) },
              { label: 'Rolling 24 hours, at most', value: line(t.maxDaily) },
            ]}
          />
        )}
      </CardBody>
      <StaffActionDialog
        open={editing}
        onClose={() => setEditing(false)}
        title="Change this merchant’s withdrawal terms"
        description="They apply to withdrawals requested from now on. Leave a field empty to follow the platform’s settings."
        confirmLabel="Save terms"
        successTitle="Withdrawal terms saved"
        validate={review}
        run={async () => {
          const saved = await saveMerchantPayoutTerms(accountId, body.current!);
          qc.setQueryData([ADMIN_KEY, 'merchant-payout-terms', accountId], saved);
        }}
      >
        <div className="stack">
          {input('fee', 'Fee per withdrawal (USD)', t?.fee.defaultUsd)}
          {input('maxWithdrawal', 'One withdrawal, at most (USD)', t?.maxWithdrawal.defaultUsd)}
          {input('maxDaily', 'Rolling 24 hours, at most (USD)', t?.maxDaily.defaultUsd)}
        </div>
      </StaffActionDialog>
    </Card>
  );
}
