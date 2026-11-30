import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminFeeRuleDto } from '@cashew/shared';
import { Input, Select } from '../../components/ui';
import { msg, t } from '../../i18n';
import { FEES_KEY, saveFeeRule } from './api';
import { StaffActionDialog } from './components';
import {
  CURRENCY_CHOICES,
  METHOD_CHOICES,
  bpsToText,
  emptyRuleForm,
  minorToText,
  validateRuleForm,
  type RuleForm,
  type RuleFormErrors,
} from './feeForm';

/** What the dialog opens with: an existing rule to edit, or a preset for a new one (e.g. the row of the schedule a rate is being added for). */
export type RuleDialogTarget = { rule: AdminFeeRuleDto } | { preset?: Partial<RuleForm> };

const formOf = (t: RuleDialogTarget): RuleForm =>
  'rule' in t
    ? {
        method: t.rule.method,
        currency: t.rule.currency,
        installments: String(t.rule.installments),
        percent: bpsToText(t.rule.percentBps),
        fixed: minorToText(t.rule.fixedAmount),
      }
    : emptyRuleForm(t.preset);

const INSTALLMENT_CHOICES = Array.from({ length: 25 }, (_, n) => ({
  value: String(n),
  label: n === 0 ? msg('Any number') : n === 1 ? msg('1 (single payment)') : String(n),
}));

/**
 * Add or change one rate (percentage + fixed amount) for a method, currency and number of installments. `accountId` = a merchant, or null for
 * the platform defaults. The key of an existing rate cannot be edited here (that would be a different rate): the three selectors are locked.
 * Saving needs a fresh authenticator code (StaffActionDialog) and only affects payments created afterwards.
 */
export function FeeRuleDialog({
  accountId,
  target,
  onClose,
}: {
  accountId: string | null;
  target: RuleDialogTarget | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<RuleForm>(() => emptyRuleForm());
  const [errors, setErrors] = useState<RuleFormErrors>({});
  const editing = !!target && 'rule' in target;

  useEffect(() => {
    if (target) {
      setForm(formOf(target));
      setErrors({});
    }
  }, [target]);

  const set = <K extends keyof RuleForm>(k: K, v: RuleForm[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (k === 'percent' || k === 'fixed' || k === 'installments') setErrors((e) => ({ ...e, [k]: undefined }));
    if (k === 'method' || k === 'currency') setErrors((e) => ({ ...e, currency: undefined }));
  };

  return (
    <StaffActionDialog
      open={!!target}
      onClose={onClose}
      title={editing ? t('Change this rate') : t('Add a rate')}
      description={t('Applies to payments created from now on. Payments that were already processed keep the rate they were charged.')}
      confirmLabel={t('Save rate')}
      successTitle={t('Rate saved')}
      validate={() => {
        const r = validateRuleForm(form);
        setErrors(r.errors);
        return !!r.value;
      }}
      run={async () => {
        const r = validateRuleForm(form);
        if (!r.value) return;
        await saveFeeRule({ accountId, ...r.value });
        await qc.invalidateQueries({ queryKey: [...FEES_KEY] });
      }}
    >
      <div className="grid cols-2">
        <Select
          label={t('Payment method')}
          options={METHOD_CHOICES.map((o) => ({ ...o, label: t(o.label) }))}
          value={form.method}
          onChange={(e) => set('method', e.target.value as RuleForm['method'])}
          disabled={editing}
        />
        <Select
          label={t('Currency')}
          options={CURRENCY_CHOICES.map((o) => ({ ...o, label: t(o.label) }))}
          value={form.currency}
          onChange={(e) => set('currency', e.target.value as RuleForm['currency'])}
          error={errors.currency}
          disabled={editing}
        />
      </div>
      <Select
        label={t('Installments')}
        hint={
          editing
            ? t('To change the method, currency or installments, add a new rate and remove this one.')
            : t('A rate for a number of installments only applies to payments with exactly that many.')
        }
        options={INSTALLMENT_CHOICES.map((o) => ({ ...o, label: t(o.label) }))}
        value={form.installments}
        onChange={(e) => set('installments', e.target.value)}
        error={errors.installments}
        disabled={editing}
      />
      <div className="grid cols-2">
        <Input
          data-autofocus=""
          label={t('Percentage (%)')}
          hint={t('Taken from the amount first, rounded to the cent.')}
          inputMode="decimal"
          autoComplete="off"
          placeholder="2.9"
          value={form.percent}
          onChange={(e) => set('percent', e.target.value)}
          error={errors.percent}
        />
        <Input
          label={form.currency === '*' ? t('Fixed amount (main unit)') : t('Fixed amount ({currency})', { currency: form.currency })}
          hint={t('Added after the percentage.')}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.30"
          value={form.fixed}
          onChange={(e) => set('fixed', e.target.value)}
          error={errors.fixed}
        />
      </div>
    </StaffActionDialog>
  );
}
