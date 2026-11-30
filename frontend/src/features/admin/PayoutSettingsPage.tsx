import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, CardBody, CardHeader, Input, PageHeader, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDateTime } from '../../lib/format';
import { t } from '../../i18n';
import { PAYOUT_SETTINGS_KEY, savePayoutSettings, usePayoutSettings } from './api';
import { StaffActionDialog } from './components';
import { PixPlatformSettings } from './PixOutAdmin';
import { useAdminTitle } from './hooks';
import { parseForm, toForm, type SettingsForm } from './payoutSettingsForm';
import { useStaff } from './session';

/**
 * The platform's withdrawal terms (ADR-0017): the flat fee, the minimum per currency, the EUR to USD rate, the limits and the anti-takeover waits.
 * Everyone who may see the desk can read it; changing it needs `payout_settings:manage` and a fresh authenticator code. Every change is audited with its
 * before and after, and only affects withdrawals requested afterwards.
 */
export function PayoutSettingsPage() {
  useAdminTitle(t('Payout settings'));
  const { can } = useStaff();
  const manage = can('payout_settings:manage');
  const qc = useQueryClient();
  const q = usePayoutSettings();
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (q.data && !form) setForm(toForm(q.data));
  }, [q.data, form]);

  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        title={t('We could not load the payout settings')}
      />
    );
  const s = q.data;
  const set = (k: keyof SettingsForm) => (e: { target: { value: string } }) => {
    setForm((f) => (f ? { ...f, [k]: e.target.value } : f));
    setErrors((x) => ({ ...x, [k]: '' }));
  };
  const field = (k: keyof SettingsForm, label: string, hint: string, extra: Record<string, unknown> = {}) => (
    <Input
      label={label}
      name={k}
      value={form?.[k] ?? ''}
      onChange={set(k)}
      error={errors[k] || undefined}
      hint={hint}
      disabled={!manage}
      autoComplete="off"
      inputMode="decimal"
      {...extra}
    />
  );
  const parsed = form && s ? parseForm(form, s) : null;

  return (
    <>
      <PageHeader
        title={t('Payout settings')}
        subtitle={t('What a USDT withdrawal costs and how it is protected. Changes apply to withdrawals requested afterwards.')}
      />
      {!s || !form ? (
        <Skeleton height={320} />
      ) : (
        <div className="stack">
          {s.eurUsdRatePpm === null && (
            <Banner tone="warn" title={t('EUR balances cannot be withdrawn yet')}>
              {t('Set the EUR to USD rate below. Until it is set, merchants with a euro balance can only withdraw USD.')}
            </Banner>
          )}
          {s.brlUsdRatePpm === null && (
            <Banner tone="warn" title={t('BRL balances cannot be withdrawn yet')}>
              {t('Set the BRL to USD rate below. Until it is set, merchants with a real balance can only withdraw USD.')}
            </Banner>
          )}
          <Card>
            <CardHeader
              title={t('Fee and minimums')}
              subtitle={t('The flat fee is deducted from every withdrawal, in US dollars. A merchant can have its own fee on its page.')}
            />
            <CardBody>
              <div className="adm-form-grid">
                {field('fee', t('Fee per withdrawal (USD)'), t('For example 5.00. Deducted from the amount asked for.'))}
                {field('minUsd', t('Minimum, USD balances'), t('The smallest withdrawal of a USD balance.'))}
                {field('minEur', t('Minimum, EUR balances'), t('The smallest withdrawal of a EUR balance, before conversion.'))}
                {field('minBrl', t('Minimum, BRL balances'), t('The smallest withdrawal of a BRL balance, before conversion.'))}
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title={t('EUR to USD rate')}
              subtitle={s.rateUpdatedAt ? t('Last set {date}', { date: formatDateTime(s.rateUpdatedAt) }) : t('Not set yet')}
            />
            <CardBody>
              {field('rate', t('US dollars per 1 euro'), t('For example 1.0850. Each withdrawal keeps the rate it was made with.'), {
                inputMode: 'decimal',
                placeholder: t('Not set'),
              })}
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title={t('BRL to USD rate')}
              subtitle={
                s.brlUsdRatePpm !== null && s.rateUpdatedAt
                  ? t('Last set {date}', { date: formatDateTime(s.rateUpdatedAt) })
                  : t('Not set yet')
              }
            />
            <CardBody>
              {field('brlRate', t('US dollars per 1 real'), t('For example 0.1800. Each withdrawal keeps the rate it was made with.'), {
                inputMode: 'decimal',
                placeholder: t('Not set'),
              })}
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title={t('Limits')}
              subtitle={t(
                'In US dollars of the value of the withdrawal. Pending withdrawals count. A merchant can have its own limits on its page.',
              )}
            />
            <CardBody>
              <div className="adm-form-grid">
                {field('maxWithdrawal', t('One withdrawal (USD)'), t('The most that can be withdrawn at once.'))}
                {field('maxDaily', t('Rolling 24 hours (USD)'), t('The most that can be requested in any 24 hours.'))}
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title={t('Waiting times')}
              subtitle={t('Protection against someone who gets into an account: 0 turns a wait off.')}
            />
            <CardBody>
              <div className="adm-form-grid">
                {field('cooloff', t('New wallet (hours)'), t('How long after it was approved a wallet cannot receive a live withdrawal.'), {
                  inputMode: 'numeric',
                })}
                {field(
                  'pause',
                  t('After a security change (hours)'),
                  t('How long withdrawals are paused after the password or the two-factor authentication changed.'),
                  { inputMode: 'numeric' },
                )}
              </div>
            </CardBody>
          </Card>
          {manage && (
            <div className="row">
              <Button
                variant="primary"
                onClick={() => {
                  const r = parseForm(form, s);
                  if (!r.ok) setErrors(r.errors);
                  else {
                    setErrors({});
                    setConfirming(true);
                  }
                }}
              >
                {t('Save settings')}
              </Button>
              {s.updatedAt && <span className="muted small">{t('Last changed {date}', { date: formatDateTime(s.updatedAt) })}</span>}
            </div>
          )}
        </div>
      )}
      <StaffActionDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('Save the payout settings?')}
        description={t(
          'They apply to withdrawals requested from now on. Withdrawals already requested keep the terms they were made with.',
        )}
        confirmLabel={t('Save settings')}
        successTitle={t('Payout settings saved')}
        run={async () => {
          if (!parsed || !parsed.ok) return;
          const saved = await savePayoutSettings(parsed.body);
          qc.setQueryData(PAYOUT_SETTINGS_KEY, saved);
          setForm(toForm(saved));
        }}
      />
      <div style={{ marginTop: 16 }}>
        <PixPlatformSettings />
      </div>
    </>
  );
}
