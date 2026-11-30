import { useState, type FormEvent } from 'react';
import {
  PixKeyAccountRequestBodySchema,
  guessPixKeyType,
  isPixKeyType,
  normalizePixKey,
  type PixKeyAccountRequestBody,
  type PixKeyType,
} from '@cashew/shared';
import { Banner, Button, Icon, Input, Select } from '../../components/ui';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import '../payout-wallets/payout-wallets.css';
import { PIX_KEY_TYPE_IDS, pixKeyTypeHint, pixKeyTypeLabel, pixKeyTypePlaceholder } from './pixKeyTypes';

export interface PixKeyFormProps {
  /** Pre-fills the name (e.g. from the legal name in verification). */
  defaultName?: string;
  /**
   * Receives the validated request (the key already in its canonical form). Resolve when it was saved; throw (an ApiError with `fields` is mapped onto the
   * inputs) to keep the form open. A resolved promise clears the typed key from memory, unless it resolves to `false` (not saved yet, e.g. waiting for the
   * password confirmation: keep what was typed).
   */
  onSubmit: (body: PixKeyAccountRequestBody) => Promise<boolean | void>;
  onCancel?: () => void;
  submitLabel?: string;
}

/** What the person has typed is only ever judged when it is long enough to be a whole key: nothing is called wrong while it is still being typed. */
const looksComplete = (type: PixKeyType, v: string): boolean => {
  const n = v.trim().length;
  return type === 'cpf' ? n >= 11 : type === 'cnpj' ? n >= 14 : type === 'phone' ? n >= 10 : type === 'random' ? n >= 36 : n >= 6;
};

/**
 * The Pix key form of Settings > Withdrawals: the KIND of key (CPF, CNPJ, e-mail, mobile phone or random key), the key, and a name to recognise it by. The key
 * is checked with the very same function as the API (`normalizePixKey`, shared) for the kind that was picked, so a CPF is never taken for a phone number.
 */
export function PixKeyForm({ defaultName = '', onSubmit, onCancel, submitLabel }: PixKeyFormProps) {
  const [keyType, setKeyType] = useState<PixKeyType>('cpf');
  const [name, setName] = useState(defaultName);
  const [key, setKey] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const valid = key.trim() !== '' && normalizePixKey(keyType, key) !== null;
  const guess = key.trim() && !valid ? guessPixKeyType(key) : null;
  const invalid = !valid && key.trim() !== '' && looksComplete(keyType, key) && !guess;

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const parsed = validate(PixKeyAccountRequestBodySchema, { kind: 'pix', keyType, key, name });
    if (parsed.errors) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    try {
      if ((await onSubmit(parsed.data)) === false) return;
      setKey('');
    } catch (e) {
      if (isApiError(e) && e.fields) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  return (
    <form
      className="stack wallet-form"
      aria-label={t('Add a Pix key')}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
      autoComplete="off"
    >
      {formError && <Banner tone="bad">{formError}</Banner>}
      <Select
        label={t('Type of key')}
        name="keyType"
        value={keyType}
        onChange={(e) => {
          if (isPixKeyType(e.target.value)) setKeyType(e.target.value);
          setErrors((x) => ({ ...x, keyType: '', key: '' }));
        }}
        options={PIX_KEY_TYPE_IDS.map((k) => ({ value: k, label: pixKeyTypeLabel(k) }))}
        hint={t('Pick the kind of key you registered in your bank. A key is always read as the kind you pick.')}
        required
      />
      <Input
        label={t('Pix key')}
        name="key"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className="mono"
        placeholder={pixKeyTypePlaceholder(keyType)}
        value={key}
        onChange={(e) => {
          setKey(e.target.value);
          setErrors((x) => ({ ...x, key: '' }));
        }}
        error={
          errors.key || (invalid ? t('This is not a valid {type}. Check it for typos.', { type: pixKeyTypeLabel(keyType) }) : undefined)
        }
        hint={
          <span className={valid ? 'check-ok' : undefined}>
            {valid && <Icon name="success" size={14} />}
            {valid ? t('Looks like a valid {type}.', { type: pixKeyTypeLabel(keyType) }) : pixKeyTypeHint(keyType)}
          </span>
        }
        required
      />
      {guess && guess !== keyType && (
        <p className="small" role="status" style={{ margin: 0 }}>
          {t('This looks like a {type}.', { type: pixKeyTypeLabel(guess) })}{' '}
          <button type="button" className="link-btn" onClick={() => setKeyType(guess)}>
            {t('Use {type}', { type: pixKeyTypeLabel(guess) })}
          </button>
        </p>
      )}
      <Input
        label={t('Name')}
        name="name"
        autoComplete="off"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setErrors((x) => ({ ...x, name: '' }));
        }}
        error={errors.name || undefined}
        hint={t('Only for you, to recognise it. For example “Company account”.')}
        required
      />
      <Banner tone="warn" title={t('Check the key before you save')}>
        {t(
          'A Pix payment cannot be undone. Make sure the key is yours and belongs to the person or company that should receive your money.',
        )}
      </Banner>
      <div className="row" style={{ gap: 8 }}>
        <Button type="submit" variant="primary" loading={pending} loadingLabel={t('Saving…')}>
          {submitLabel ?? t('Add Pix key')}
        </Button>
        {onCancel && <Button onClick={onCancel}>{t('Cancel')}</Button>}
      </div>
    </form>
  );
}
