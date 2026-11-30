import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PIX_OUT_BOUNDS, parseMajorToMinor, type AdminPixSettings, type AdminPixTermsUpdate } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Dialog, Input, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDateTime, money } from '../../lib/format';
import { useSubmit } from '../../lib/hooks';
import { t } from '../../i18n';
import { minorToMajor } from '../payments/money';
import { KeyValues, StaffActionDialog } from './components';
import {
  PIX_SETTINGS_KEY,
  pixOutMerchantKey,
  savePixSettings,
  saveMerchantPixTerms,
  switchMerchantPixOut,
  usePixOutMerchant,
  usePixSettings,
} from './pixOutApi';
import { useStaff } from './session';

/**
 * PIX OUT for one merchant (ADR-0034): the first of its two switches (Cash.ew's) and the merchant's own Pix terms. Reading needs `payouts:read`; EVERYTHING that
 * changes needs `pix_out:manage` (administrators). The switch asks for a fresh single-use authenticator code and is audited; switching it OFF stops the API at
 * once and clears the owner's own switch too.
 */
export function MerchantPixOutCard({ accountId }: { accountId: string }) {
  const { can } = useStaff();
  const manage = can('pix_out:manage');
  const qc = useQueryClient();
  const q = usePixOutMerchant(accountId);
  const [switching, setSwitching] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ fee: '', maxPerTransfer: '', maxDaily: '', maxPerHour: '', approvalThreshold: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const body = useRef<AdminPixTermsUpdate | null>(null);

  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load PIX OUT')} />;
  const m = q.data;
  const line = (v: { override: number | null; effective: number }) => (
    <>
      {money(v.effective, 'BRL')}{' '}
      {v.override !== null ? <Badge tone="brand">{t('Custom')}</Badge> : <Badge tone="neutral">{t('Platform')}</Badge>}
    </>
  );

  const open = () => {
    if (!m) return;
    const f = (v: number | null) => (v === null ? '' : minorToMajor(v));
    setDraft({
      fee: f(m.terms.fee.override),
      maxPerTransfer: f(m.terms.maxPerTransfer.override),
      maxDaily: f(m.terms.maxDaily.override),
      maxPerHour: m.terms.maxPerHour.override === null ? '' : String(m.terms.maxPerHour.override),
      approvalThreshold: f(m.terms.approvalThreshold.override),
    });
    setErrors({});
    setEditing(true);
  };
  const money_ = (text: string, min: number, max: number, key: string, e: Record<string, string>): number | null => {
    if (!text.trim()) return null;
    const minor = parseMajorToMinor(text);
    if (minor === null || minor < min || minor > max) {
      e[key] = t('Between {min} and {max}, or leave it empty', { min: minorToMajor(min), max: minorToMajor(max) });
      return null;
    }
    return minor;
  };
  const review = () => {
    const e: Record<string, string> = {};
    let perHour: number | null = null;
    if (draft.maxPerHour.trim()) {
      const n = Number(draft.maxPerHour);
      if (!Number.isInteger(n) || n < PIX_OUT_BOUNDS.perHour.min || n > PIX_OUT_BOUNDS.perHour.max)
        e.maxPerHour = t('A whole number between {min} and {max}, or leave it empty', {
          min: PIX_OUT_BOUNDS.perHour.min,
          max: PIX_OUT_BOUNDS.perHour.max,
        });
      else perHour = n;
    }
    const next: AdminPixTermsUpdate = {
      fee: money_(draft.fee, PIX_OUT_BOUNDS.fee.min, PIX_OUT_BOUNDS.fee.max, 'fee', e),
      maxPerTransfer: money_(draft.maxPerTransfer, PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 100, 'maxPerTransfer', e),
      maxDaily: money_(draft.maxDaily, PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 1000, 'maxDaily', e),
      maxPerHour: perHour,
      approvalThreshold: money_(
        draft.approvalThreshold,
        PIX_OUT_BOUNDS.amount.min,
        PIX_OUT_BOUNDS.amount.max * 100,
        'approvalThreshold',
        e,
      ),
    };
    setErrors(e);
    if (Object.keys(e).length) return false;
    body.current = next;
    return true;
  };
  const input = (k: keyof typeof draft, label: string, hintValue: string) => (
    <Input
      label={label}
      name={k}
      value={draft[k]}
      onChange={(e) => {
        setDraft((d) => ({ ...d, [k]: e.target.value }));
        setErrors((x) => ({ ...x, [k]: '' }));
      }}
      error={errors[k] || undefined}
      hint={t('Empty = the platform’s value ({value}).', { value: hintValue })}
      autoComplete="off"
      inputMode="decimal"
      placeholder={t('Platform')}
    />
  );

  return (
    <Card>
      <CardHeader
        title={t('PIX OUT')}
        subtitle={t(
          'Lets this merchant’s servers send Pix withdrawals to any Pix key through the API. Off by default; both Cash.ew and the owner must switch it on.',
        )}
        {...(manage && m
          ? {
              actions: (
                <div className="row" style={{ gap: 6 }}>
                  <Button size="sm" onClick={open}>
                    {t('Edit terms')}
                  </Button>
                  <Button size="sm" variant={m.staffEnabled ? 'danger' : 'primary'} onClick={() => setSwitching(!m.staffEnabled)}>
                    {m.staffEnabled ? t('Switch off') : t('Allow PIX OUT')}
                  </Button>
                </div>
              ),
            }
          : {})}
      />
      <CardBody>
        {!m ? (
          <Skeleton height={80} />
        ) : (
          <KeyValues
            items={[
              {
                label: t('Cash.ew'),
                value: m.staffEnabled ? (
                  <Badge tone="good">
                    {t('Allowed')}
                    {m.staffEnabledAt ? ` · ${formatDateTime(m.staffEnabledAt)}` : ''}
                  </Badge>
                ) : (
                  <Badge tone="neutral">{t('Off')}</Badge>
                ),
              },
              {
                label: t('Account owner'),
                value: m.merchantEnabled ? (
                  <Badge tone="good">
                    {t('On')}
                    {m.merchantEnabledAt ? ` · ${formatDateTime(m.merchantEnabledAt)}` : ''}
                  </Badge>
                ) : (
                  <Badge tone="neutral">{t('Off')}</Badge>
                ),
              },
              {
                label: t('Working now'),
                value: m.active ? <Badge tone="good">{t('Yes')}</Badge> : <Badge tone="neutral">{t('No')}</Badge>,
              },
              { label: t('Keys with the permission'), value: String(m.keysWithCapability) },
              { label: t('Fee per withdrawal'), value: line(m.terms.fee) },
              { label: t('One withdrawal, at most'), value: line(m.terms.maxPerTransfer) },
              { label: t('Rolling 24 hours, at most'), value: line(m.terms.maxDaily) },
              {
                label: t('Per hour, at most'),
                value: `${m.terms.maxPerHour.effective}${m.terms.maxPerHour.override !== null ? ` · ${t('Custom')}` : ''}`,
              },
              { label: t('Needs approval from'), value: line(m.terms.approvalThreshold) },
            ]}
          />
        )}
      </CardBody>
      <SwitchDialog
        target={switching}
        accountId={accountId}
        onClose={() => setSwitching(null)}
        onDone={(state) => qc.setQueryData(pixOutMerchantKey(accountId), state)}
      />
      <StaffActionDialog
        open={editing}
        onClose={() => setEditing(false)}
        title={t('Change this merchant’s Pix terms')}
        description={t('They apply to Pix withdrawals requested from now on. Leave a field empty to follow the platform’s settings.')}
        confirmLabel={t('Save terms')}
        successTitle={t('Pix terms saved')}
        validate={review}
        run={async () => {
          qc.setQueryData(pixOutMerchantKey(accountId), await saveMerchantPixTerms(accountId, body.current!));
        }}
      >
        <div className="stack">
          {input('fee', t('Fee per withdrawal (BRL)'), m ? money(m.terms.fee.effective, 'BRL') : '')}
          {input('maxPerTransfer', t('One withdrawal, at most (BRL)'), m ? money(m.terms.maxPerTransfer.effective, 'BRL') : '')}
          {input('maxDaily', t('Rolling 24 hours, at most (BRL)'), m ? money(m.terms.maxDaily.effective, 'BRL') : '')}
          {input('maxPerHour', t('Withdrawals per hour, at most'), m ? String(m.terms.maxPerHour.effective) : '')}
          {input('approvalThreshold', t('Needs our approval from (BRL)'), m ? money(m.terms.approvalThreshold.effective, 'BRL') : '')}
        </div>
      </StaffActionDialog>
    </Card>
  );
}

function SwitchDialog({
  target,
  accountId,
  onClose,
  onDone,
}: {
  target: boolean | null;
  accountId: string;
  onClose: () => void;
  onDone: (s: Awaited<ReturnType<typeof switchMerchantPixOut>>) => void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    if (!/^\d{6}$/.test(code)) {
      setError(t('Enter the 6-digit code from your authenticator app'));
      return;
    }
    try {
      onDone(await switchMerchantPixOut(accountId, !!target, code));
      setCode('');
      onClose();
    } catch (e) {
      setCode('');
      if (isApiError(e) && e.code === 'mfa_invalid') setError(e.message);
      else setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });
  if (target === null) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      dismissable={false}
      title={target ? t('Allow PIX OUT for this merchant?') : t('Switch off PIX OUT for this merchant?')}
      description={
        target
          ? t(
              'The merchant’s owner still has to switch it on, and its keys wait for a short period. We will email everyone on the account.',
            )
          : t(
              'Their servers can no longer request Pix withdrawals, at once. The owner’s own switch is cleared too. We will email everyone on the account.',
            )
      }
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant={target ? 'primary' : 'danger'}
            type="submit"
            form="pix-out-staff-switch"
            loading={pending}
            loadingLabel={t('Confirming')}
          >
            {target ? t('Allow PIX OUT') : t('Switch off')}
          </Button>
        </>
      }
    >
      <form
        id="pix-out-staff-switch"
        className="stack"
        noValidate
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {formError && <Banner tone="bad">{formError}</Banner>}
        <Input
          data-autofocus=""
          label={t('Authenticator code')}
          name="totpCode"
          className="control-code mono"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          placeholder="000000"
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, ''));
            setError(undefined);
          }}
          error={error}
          hint={t('A new code, not one you have already used.')}
          required
        />
      </form>
    </Dialog>
  );
}

/** The platform's Pix terms (fee, minimum, limits, approval threshold and the waiting period). Everyone who sees the desk reads them; `pix_out:manage` changes them. */
export function PixPlatformSettings() {
  const { can } = useStaff();
  const manage = can('pix_out:manage');
  const qc = useQueryClient();
  const q = usePixSettings();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<keyof AdminPixSettings, string>>({
    fee: '',
    min: '',
    maxPerTransfer: '',
    maxDaily: '',
    maxPerHour: '',
    approvalThreshold: '',
    cooloffHours: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const body = useRef<AdminPixSettings | null>(null);
  if (q.isError)
    return (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load the Pix terms')} />
    );
  const s = q.data;

  const open = () => {
    if (!s) return;
    setDraft({
      fee: minorToMajor(s.fee),
      min: minorToMajor(s.min),
      maxPerTransfer: minorToMajor(s.maxPerTransfer),
      maxDaily: minorToMajor(s.maxDaily),
      maxPerHour: String(s.maxPerHour),
      approvalThreshold: minorToMajor(s.approvalThreshold),
      cooloffHours: String(s.cooloffHours),
    });
    setErrors({});
    setEditing(true);
  };
  const review = () => {
    const e: Record<string, string> = {};
    const cents = (k: keyof AdminPixSettings, min: number, max: number) => {
      const v = parseMajorToMinor(draft[k]);
      if (v === null || v < min || v > max) {
        e[k] = t('Between {min} and {max}', { min: minorToMajor(min), max: minorToMajor(max) });
        return min;
      }
      return v;
    };
    const whole = (k: keyof AdminPixSettings, min: number, max: number) => {
      const n = Number(draft[k]);
      if (!draft[k].trim() || !Number.isInteger(n) || n < min || n > max) {
        e[k] = t('A whole number between {min} and {max}', { min, max });
        return min;
      }
      return n;
    };
    const next: AdminPixSettings = {
      fee: cents('fee', PIX_OUT_BOUNDS.fee.min, PIX_OUT_BOUNDS.fee.max),
      min: cents('min', PIX_OUT_BOUNDS.min.min, PIX_OUT_BOUNDS.min.max),
      maxPerTransfer: cents('maxPerTransfer', PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 100),
      maxDaily: cents('maxDaily', PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 1000),
      maxPerHour: whole('maxPerHour', PIX_OUT_BOUNDS.perHour.min, PIX_OUT_BOUNDS.perHour.max),
      approvalThreshold: cents('approvalThreshold', PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 100),
      cooloffHours: whole('cooloffHours', PIX_OUT_BOUNDS.cooloffHours.min, PIX_OUT_BOUNDS.cooloffHours.max),
    };
    setErrors(e);
    if (Object.keys(e).length) return false;
    body.current = next;
    return true;
  };
  const input = (k: keyof AdminPixSettings, label: string) => (
    <Input
      label={label}
      name={k}
      value={draft[k]}
      onChange={(e) => {
        setDraft((d) => ({ ...d, [k]: e.target.value }));
        setErrors((x) => ({ ...x, [k]: '' }));
      }}
      error={errors[k] || undefined}
      autoComplete="off"
      inputMode="decimal"
    />
  );

  return (
    <Card>
      <CardHeader
        title={t('Pix withdrawals')}
        subtitle={t('The platform’s terms for BRL withdrawals by Pix and for PIX OUT. A merchant may have its own.')}
        {...(manage && s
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
        {!s ? (
          <Skeleton height={80} />
        ) : (
          <KeyValues
            items={[
              { label: t('Fee per withdrawal'), value: money(s.fee, 'BRL') },
              { label: t('Smallest amount'), value: money(s.min, 'BRL') },
              { label: t('One withdrawal, at most'), value: money(s.maxPerTransfer, 'BRL') },
              { label: t('Rolling 24 hours, at most'), value: money(s.maxDaily, 'BRL') },
              { label: t('Per hour, at most'), value: String(s.maxPerHour) },
              { label: t('Needs approval from'), value: money(s.approvalThreshold, 'BRL') },
              { label: t('Waiting period of PIX OUT'), value: t('{n} hours', { n: s.cooloffHours }) },
            ]}
          />
        )}
      </CardBody>
      <StaffActionDialog
        open={editing}
        onClose={() => setEditing(false)}
        title={t('Change the Pix terms')}
        description={t('They apply to Pix withdrawals requested from now on. A merchant’s own terms win over these.')}
        confirmLabel={t('Save terms')}
        successTitle={t('Pix terms saved')}
        validate={review}
        run={async () => {
          qc.setQueryData(PIX_SETTINGS_KEY, await savePixSettings(body.current!));
        }}
      >
        <div className="stack">
          {input('fee', t('Fee per withdrawal (BRL)'))}
          {input('min', t('Smallest amount (BRL)'))}
          {input('maxPerTransfer', t('One withdrawal, at most (BRL)'))}
          {input('maxDaily', t('Rolling 24 hours, at most (BRL)'))}
          {input('maxPerHour', t('Withdrawals per hour, at most'))}
          {input('approvalThreshold', t('Needs approval from (BRL)'))}
          {input('cooloffHours', t('Waiting period of PIX OUT, in hours'))}
        </div>
      </StaffActionDialog>
    </Card>
  );
}
