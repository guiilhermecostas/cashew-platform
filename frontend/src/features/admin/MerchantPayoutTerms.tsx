import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PAYOUT_FEE_MAX_USD, PAYOUT_LIMIT_BOUNDS, parseMajorToMinor } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader, Input, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { money } from '../../lib/format';
import { t } from '../../i18n';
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
    errors[key] = t('{label}: between {min} and {max}, or leave it empty', { label, min: minorToMajor(min), max: minorToMajor(max) });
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
      <ErrorState
        error={q.error}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        title={t('We could not load the withdrawal terms')}
      />
    );
  const terms = q.data;
  const line = (v: { overrideUsd: number | null; effectiveUsd: number }) => (
    <>
      {money(v.effectiveUsd, 'USD')}{' '}
      {v.overrideUsd !== null ? <Badge tone="brand">{t('Custom')}</Badge> : <Badge tone="neutral">{t('Platform')}</Badge>}
    </>
  );

  const open = () => {
    if (!terms) return;
    setDraft({
      fee: terms.fee.overrideUsd === null ? '' : minorToMajor(terms.fee.overrideUsd),
      maxWithdrawal: terms.maxWithdrawal.overrideUsd === null ? '' : minorToMajor(terms.maxWithdrawal.overrideUsd),
      maxDaily: terms.maxDaily.overrideUsd === null ? '' : minorToMajor(terms.maxDaily.overrideUsd),
    });
    setErrors({});
    setEditing(true);
  };
  const review = () => {
    const e: Record<string, string> = {};
    const next = {
      feeUsd: blankToNull(draft.fee, 0, PAYOUT_FEE_MAX_USD, t('The fee'), e, 'fee'),
      maxWithdrawalUsd: blankToNull(
        draft.maxWithdrawal,
        PAYOUT_LIMIT_BOUNDS.min,
        PAYOUT_LIMIT_BOUNDS.max,
        t('The limit of one withdrawal'),
        e,
        'maxWithdrawal',
      ),
      maxDailyUsd: blankToNull(draft.maxDaily, PAYOUT_LIMIT_BOUNDS.min, PAYOUT_LIMIT_BOUNDS.max, t('The daily limit'), e, 'maxDaily'),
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
      hint={
        platform === undefined
          ? t('Empty = the platform’s value.')
          : t('Empty = the platform’s value ({amount}).', { amount: money(platform, 'USD') })
      }
      autoComplete="off"
      inputMode="decimal"
      placeholder={t('Platform')}
    />
  );

  return (
    <Card>
      <CardHeader
        title={t('Withdrawal terms')}
        subtitle={t('This merchant’s own fee and limits. Anything left empty follows the platform’s settings.')}
        {...(manage && terms
          ? {
              actions: (
                <Button size="sm" onClick={open}>
                  {t('Edit')}
                </Button>
              ),
            }
          : {})}
      />
      <CardBody>
        {!terms ? (
          <Skeleton height={80} />
        ) : (
          <KeyValues
            items={[
              { label: t('Fee per withdrawal'), value: line(terms.fee) },
              { label: t('One withdrawal, at most'), value: line(terms.maxWithdrawal) },
              { label: t('Rolling 24 hours, at most'), value: line(terms.maxDaily) },
            ]}
          />
        )}
      </CardBody>
      <StaffActionDialog
        open={editing}
        onClose={() => setEditing(false)}
        title={t('Change this merchant’s withdrawal terms')}
        description={t('They apply to withdrawals requested from now on. Leave a field empty to follow the platform’s settings.')}
        confirmLabel={t('Save terms')}
        successTitle={t('Withdrawal terms saved')}
        validate={review}
        run={async () => {
          const saved = await saveMerchantPayoutTerms(accountId, body.current!);
          qc.setQueryData([ADMIN_KEY, 'merchant-payout-terms', accountId], saved);
        }}
      >
        <div className="stack">
          {input('fee', t('Fee per withdrawal (USD)'), terms?.fee.defaultUsd)}
          {input('maxWithdrawal', t('One withdrawal, at most (USD)'), terms?.maxWithdrawal.defaultUsd)}
          {input('maxDaily', t('Rolling 24 hours, at most (USD)'), terms?.maxDaily.defaultUsd)}
        </div>
      </StaffActionDialog>
    </Card>
  );
}
