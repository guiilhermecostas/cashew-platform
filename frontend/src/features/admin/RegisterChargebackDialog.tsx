import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { CHARGEBACK_LIMITS, CHARGEBACK_REASONS, parseMajorToMinor, type ChargebackReason } from '@cashew/shared';
import { Input, Select, Textarea } from '../../components/ui';
import { t } from '../../i18n';
import { ApiError, isApiError } from '../../lib/api';
import { ADMIN_KEY, registerChargeback } from './api';
import { StaffActionDialog } from './components';
import { CB_REASON_LABEL } from './chargebackLabels';

const PAYMENT_ID = /^[A-Za-z0-9_-]{5,80}$/;

/** What each refusal of the server means for the person at the desk. */
function plain(e: unknown): unknown {
  if (!isApiError(e)) return e;
  if (e.status === 404) return new ApiError(404, e.code, t('No payment has this id. Check it and try again.'));
  if (e.status === 409)
    return new ApiError(
      409,
      e.code,
      t('{message} A payment can have one chargeback, and only a succeeded payment can be disputed.', { message: e.message }),
    );
  if (e.status === 400 && e.fields?.amount)
    return new ApiError(400, e.code, t('The disputed amount cannot be more than the payment.'), e.fields);
  return e;
}

/**
 * Register a chargeback the provider reported outside the webhook (ADR-0029). The payment decides the merchant and the mode. Needs
 * `chargebacks:manage` and the step-up like every action that moves money: the debit happens the moment it is registered.
 */
export function RegisterChargebackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [paymentId, setPaymentId] = useState('');
  const [reason, setReason] = useState<ChargebackReason | ''>('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ paymentId?: string; reason?: string; amount?: string }>({});

  const reset = () => {
    setPaymentId('');
    setReason('');
    setAmount('');
    setNote('');
    setErrors({});
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <StaffActionDialog
      open={open}
      onClose={close}
      title={t('Register a chargeback')}
      description={t(
        "The amount is debited from the merchant's balance right away, and the merchant is asked to answer. Use this when the provider told you about a dispute outside the usual notification.",
      )}
      confirmLabel={t('Register chargeback')}
      successTitle={t('Chargeback registered')}
      validate={() => {
        const next: typeof errors = {};
        if (!PAYMENT_ID.test(paymentId.trim())) next.paymentId = t('Enter the payment id (it starts with cashew_id_)');
        if (!reason) next.reason = t('Choose a reason');
        if (amount.trim() && parseMajorToMinor(amount) === null)
          next.amount = t('Enter an amount like 25.00, or leave it empty for the whole payment');
        else if (amount.trim() && parseMajorToMinor(amount) === 0) next.amount = t('The amount must be more than zero');
        setErrors(next);
        return Object.keys(next).length === 0;
      }}
      run={async () => {
        try {
          const minor = amount.trim() ? parseMajorToMinor(amount) : null;
          const created = await registerChargeback({
            paymentId: paymentId.trim(),
            reason: reason as ChargebackReason,
            ...(minor ? { amount: minor } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          });
          await qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
          reset();
          navigate(`/admin/chargebacks/${encodeURIComponent(created.chargeback.id)}`);
        } catch (e) {
          throw plain(e);
        }
      }}
    >
      <Input
        data-autofocus=""
        label={t('Payment id')}
        hint={t('The id of the disputed payment, from the Payments list.')}
        autoComplete="off"
        spellCheck={false}
        maxLength={80}
        value={paymentId}
        onChange={(e) => {
          setPaymentId(e.target.value);
          setErrors((x) => ({ ...x, paymentId: undefined }));
        }}
        error={errors.paymentId}
        required
      />
      <Select
        label={t('Reason')}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value as ChargebackReason | '');
          setErrors((x) => ({ ...x, reason: undefined }));
        }}
        options={[
          { value: '', label: t('Choose a reason') },
          ...CHARGEBACK_REASONS.map((r) => ({ value: r, label: t(CB_REASON_LABEL[r]) })),
        ]}
        error={errors.reason}
        required
      />
      <Input
        label={t('Disputed amount (optional)')}
        hint={t("In the payment's currency. Leave empty to dispute the whole payment.")}
        inputMode="decimal"
        autoComplete="off"
        maxLength={14}
        value={amount}
        onChange={(e) => {
          setAmount(e.target.value);
          setErrors((x) => ({ ...x, amount: undefined }));
        }}
        error={errors.amount}
      />
      <Textarea
        label={t('Internal note (optional)')}
        hint={t('Only staff can read this. The merchant never sees it.')}
        rows={3}
        maxLength={CHARGEBACK_LIMITS.noteMaxChars}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </StaffActionDialog>
  );
}
