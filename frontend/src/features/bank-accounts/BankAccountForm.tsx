import { useState, type FormEvent } from 'react';
import { BankAccountRequestSchema, type BankAccountRequest } from '@cashew/shared';
import { Banner, Button, Icon, Input, Segmented } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { checkIban, checkRouting, compactIban, formatIban, type FieldCheck } from './bank';
import './bank-accounts.css';

export type BankCurrency = BankAccountRequest['currency'];

function checkHint(c: FieldCheck, okText: string, idle: string): { hint: string; error?: string } {
  if (c.state === 'invalid') return { hint: idle, error: c.message ?? 'Invalid' };
  if (c.state === 'valid') return { hint: okText };
  return { hint: idle };
}

export interface BankAccountFormProps {
  /** Pre-fills the holder name (e.g. the legal name from verification). */
  defaultHolder?: string;
  defaultCurrency?: BankCurrency;
  /** Fixes the currency (no switch), e.g. "Add USD payout account". */
  lockedCurrency?: BankCurrency;
  /**
   * Receives the validated request. Resolve when it was saved; throw (an ApiError with `fields` is mapped onto the inputs) to keep the form open.
   * A resolved promise clears the typed account numbers from memory, unless it resolves to `false` (not saved yet, e.g. waiting for the
   * password confirmation: keep what was typed).
   */
  onSubmit: (body: BankAccountRequest) => Promise<boolean | void>;
  onCancel?: () => void;
  submitLabel?: string;
}

/**
 * The payout bank account form shared by the verification wizard and Settings > Payouts: the same currency switch, fields, live checks
 * (IBAN checksum, ABA routing checksum) and the same Zod schema as the API (`BankAccountRequestSchema`).
 */
export function BankAccountForm({
  defaultHolder = '',
  defaultCurrency = 'USD',
  lockedCurrency,
  onSubmit,
  onCancel,
  submitLabel = 'Add bank account',
}: BankAccountFormProps) {
  const [currency, setCurrency] = useState<BankCurrency>(lockedCurrency ?? defaultCurrency);
  const [holder, setHolder] = useState(defaultHolder);
  const [iban, setIban] = useState('');
  const [routing, setRouting] = useState('');
  const [account, setAccount] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const ibanCheck = checkIban(iban);
  const routingCheck = checkRouting(routing);
  const ibanFeedback = checkHint(ibanCheck, 'Looks like a valid IBAN.', 'Spaces are fine. Example: DE89 3704 0044 0532 0130 00');
  const routingFeedback = checkHint(routingCheck, 'Valid routing number.', 'The 9 digits at the bottom-left of a US cheque.');

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const body =
      currency === 'EUR'
        ? { currency, accountHolder: holder, iban: compactIban(iban) }
        : { currency, accountHolder: holder, routingNumber: routing.trim(), accountNumber: account.trim() };
    const parsed = validate(BankAccountRequestSchema, body);
    if (parsed.errors) {
      const e = { ...parsed.errors };
      if (e.iban) e.iban = ibanCheck.message ?? 'Enter a valid IBAN';
      setErrors(e);
      return;
    }
    setErrors({});
    try {
      if ((await onSubmit(parsed.data)) === false) return;
      setIban('');
      setRouting('');
      setAccount('');
    } catch (e) {
      if (isApiError(e) && e.fields) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : 'Something went wrong. Please try again.');
    }
  });

  return (
    <form
      className="stack bank-form"
      aria-label="Add a bank account"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
      autoComplete="off"
    >
      {formError && <Banner tone="bad">{formError}</Banner>}
      {!lockedCurrency && (
        <Segmented
          label="Account currency"
          value={currency}
          onChange={(v) => {
            setCurrency(v);
            setErrors({});
          }}
          options={[
            { value: 'USD', label: 'USD · US account' },
            { value: 'EUR', label: 'EUR · IBAN' },
          ]}
        />
      )}
      <Input
        label="Account holder name"
        name="accountHolder"
        autoComplete="off"
        value={holder}
        onChange={(e) => {
          setHolder(e.target.value);
          setErrors((x) => ({ ...x, accountHolder: '' }));
        }}
        error={errors.accountHolder || undefined}
        hint="Must match the name on the bank account."
        required
      />
      {currency === 'EUR' ? (
        <Input
          label="IBAN"
          name="iban"
          autoComplete="off"
          inputMode="text"
          autoCapitalize="characters"
          spellCheck={false}
          className="mono"
          value={iban}
          onChange={(e) => {
            setIban(formatIban(e.target.value));
            setErrors((x) => ({ ...x, iban: '' }));
          }}
          error={errors.iban || ibanFeedback.error}
          hint={
            <span className={ibanCheck.state === 'valid' ? 'check-ok' : undefined}>
              {ibanCheck.state === 'valid' && <Icon name="success" size={14} />}
              {ibanFeedback.hint}
            </span>
          }
          required
        />
      ) : (
        <div className="bank-form-grid">
          <Input
            label="Routing number"
            name="routing"
            autoComplete="off"
            inputMode="numeric"
            maxLength={9}
            className="mono"
            value={routing}
            onChange={(e) => {
              setRouting(e.target.value.replace(/\D/g, ''));
              setErrors((x) => ({ ...x, routingNumber: '' }));
            }}
            error={errors.routingNumber || routingFeedback.error}
            hint={
              <span className={routingCheck.state === 'valid' ? 'check-ok' : undefined}>
                {routingCheck.state === 'valid' && <Icon name="success" size={14} />}
                {routingFeedback.hint}
              </span>
            }
            required
          />
          <Input
            label="Account number"
            name="accountNumber"
            autoComplete="off"
            inputMode="numeric"
            maxLength={17}
            className="mono"
            value={account}
            onChange={(e) => {
              setAccount(e.target.value.replace(/\D/g, ''));
              setErrors((x) => ({ ...x, accountNumber: '' }));
            }}
            error={errors.accountNumber || undefined}
            hint="4 to 17 digits."
            required
          />
        </div>
      )}
      <div className="row" style={{ gap: 8 }}>
        <Button type="submit" variant="primary" loading={pending} loadingLabel="Saving…">
          {submitLabel}
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
