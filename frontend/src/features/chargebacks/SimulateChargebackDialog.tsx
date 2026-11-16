import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CHARGEBACK_REASONS, parseMajorToMinor, type ChargebackReason, type Currency } from '@cashew/shared';
import { Banner, Button, Dialog, Input, Select, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useSimulateChargeback } from './api';
import { reasonLabel } from './sharedTexts';

/** Test mode only: opens a chargeback on a test payment so the whole life of one can be tried. Nothing is real. */
export function SimulateChargebackDialog({
  payment,
  open,
  onClose,
}: {
  payment: { id: string; amount: number; currency: Currency };
  open: boolean;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ChargebackReason>('fraudulent');
  const [amountText, setAmountText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();
  const sim = useSimulateChargeback(payment.id);
  const navigate = useNavigate();
  const { toast } = useToast();

  const submit = () => {
    setError(undefined);
    setFormError(undefined);
    let amount: number | undefined;
    if (amountText.trim()) {
      const minor = parseMajorToMinor(amountText);
      if (minor === null || minor < 1) return setError(t('Enter an amount like 12.50'));
      if (minor > payment.amount)
        return setError(t('The amount cannot be more than the payment ({amount})', { amount: money(payment.amount, payment.currency) }));
      amount = minor;
    }
    sim.mutate(
      { reason, ...(amount !== undefined ? { amount } : {}) },
      {
        onSuccess: (d) => {
          onClose();
          toast({ title: t('Test chargeback created'), description: t('Answer it to see how it ends.'), tone: 'good' });
          navigate(`/chargebacks?id=${encodeURIComponent(d.chargeback.id)}`);
        },
        onError: (e) => setFormError(isApiError(e) ? e.message : t('We could not create the chargeback. Please try again.')),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={() => !sim.isPending && onClose()}
      title={t('Simulate a chargeback')}
      description={t('Test mode only. Creates a chargeback on this test payment so you can try answering it: nothing is real.')}
      footer={
        <>
          <Button onClick={onClose} disabled={sim.isPending}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" loading={sim.isPending} loadingLabel={t('Creating…')} onClick={submit}>
            {t('Create test chargeback')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Select
          label={t('Reason')}
          value={reason}
          options={CHARGEBACK_REASONS.map((r) => ({ value: r, label: reasonLabel(r) }))}
          onChange={(e) => setReason(e.target.value as ChargebackReason)}
        />
        <Input
          label={t('Amount (optional)')}
          hint={t('Leave empty to dispute the whole payment ({amount}).', { amount: money(payment.amount, payment.currency) })}
          inputMode="decimal"
          placeholder="0.00"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
          error={error}
          autoComplete="off"
        />
        <p className="muted small">
          {t('The amount is taken from your test balance. Contesting it ends as won (it comes back); accepting it ends as lost.')}
        </p>
        {formError && (
          <Banner tone="bad" title={t('Could not create the chargeback')}>
            {formError}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}
