import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MARKETING_LIMITS } from '@cashew/shared';
import { Banner, Button, Card, CardBody, CardHeader, Input, PageHeader, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDateTime, formatNumber } from '../../lib/format';
import { t } from '../../i18n';
import { MARKETING_SETTINGS_KEY, saveMarketingSettings, useMarketingSettings } from './engagementApi';
import { StaffActionDialog } from './components';
import { useAdminTitle } from './hooks';
import { MarketingTabs } from './MarketingTabs';

/** The sending limits and the postal address printed in every campaign's footer. They protect the sender's reputation and the provider's quota. */
export function MarketingLimitsPage() {
  useAdminTitle(t('Sending limits'));
  const qc = useQueryClient();
  const q = useMarketingSettings();
  const [v, setV] = useState({ perSecond: '', perDay: '', footerAddress: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (q.data) setV({ perSecond: String(q.data.perSecond), perDay: String(q.data.perDay), footerAddress: q.data.footerAddress });
  }, [q.data]);

  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        title={t('We could not load the sending limits')}
      />
    );
  const s = q.data;
  const parse = () => {
    const e: Record<string, string> = {};
    const ps = Number(v.perSecond);
    const pd = Number(v.perDay);
    if (!Number.isInteger(ps) || ps < 1 || ps > MARKETING_LIMITS.perSecondMax)
      e.perSecond = t('Whole number from 1 to {max}', { max: formatNumber(MARKETING_LIMITS.perSecondMax) });
    if (!Number.isInteger(pd) || pd < 1 || pd > MARKETING_LIMITS.perDayMax)
      e.perDay = t('Whole number from 1 to {max}', { max: formatNumber(MARKETING_LIMITS.perDayMax) });
    if (v.footerAddress.length > 200 || /[\r\n]/.test(v.footerAddress)) e.footerAddress = t('One line, up to 200 characters');
    setErrors(e);
    return Object.keys(e).length ? null : { perSecond: ps, perDay: pd, footerAddress: v.footerAddress.trim() };
  };

  return (
    <>
      <PageHeader title={t('Marketing')} subtitle={t('E-mail campaigns to your users.')} />
      <MarketingTabs />
      {!s ? (
        <Skeleton height={260} />
      ) : (
        <div className="stack">
          <Banner tone="info" title={t("Check your e-mail provider's quota")}>
            {t(
              'The daily limit should stay under what your provider allows. On a free plan the sender may only reach the account owner until a sending domain is verified.',
            )}
          </Banner>
          <Card>
            <CardHeader
              title={t('Sending speed')}
              subtitle={t('{sent} of {limit} sent today (UTC day).', { sent: formatNumber(s.sentToday), limit: formatNumber(s.perDay) })}
            />
            <CardBody>
              <div className="adm-form-grid">
                <Input
                  label={t('Messages per second')}
                  inputMode="numeric"
                  value={v.perSecond}
                  error={errors.perSecond || undefined}
                  onChange={(e) => setV({ ...v, perSecond: e.target.value })}
                  hint={t('Across all campaigns.')}
                />
                <Input
                  label={t('Messages per day')}
                  inputMode="numeric"
                  value={v.perDay}
                  error={errors.perDay || undefined}
                  onChange={(e) => setV({ ...v, perDay: e.target.value })}
                  hint={t('When it is reached, sending resumes the next day.')}
                />
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title={t('Footer address')}
              subtitle={t("Printed at the bottom of every campaign (most countries' rules ask for a postal address).")}
            />
            <CardBody>
              <Input
                label={t('Postal address')}
                value={v.footerAddress}
                error={errors.footerAddress || undefined}
                onChange={(e) => setV({ ...v, footerAddress: e.target.value })}
                autoComplete="off"
                maxLength={200}
              />
            </CardBody>
          </Card>
          <div className="row">
            <Button variant="primary" onClick={() => parse() && setConfirming(true)}>
              {t('Save limits')}
            </Button>
            {s.updatedAt && <span className="muted small">{t('Last changed {date}', { date: formatDateTime(s.updatedAt) })}</span>}
          </div>
        </div>
      )}
      <StaffActionDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('Save the sending limits?')}
        description={t('They apply to every campaign from the next message on.')}
        confirmLabel={t('Save')}
        successTitle={t('Limits saved')}
        run={async () => {
          const body = parse();
          if (!body) throw new Error('invalid');
          await saveMarketingSettings(body);
          await qc.invalidateQueries({ queryKey: MARKETING_SETTINGS_KEY });
        }}
      />
    </>
  );
}
