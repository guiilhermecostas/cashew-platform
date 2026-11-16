import { useState, type FormEvent } from 'react';
import {
  PAYOUT_NETWORKS,
  PAYOUT_NETWORK_META,
  PayoutAccountRequestBodySchema,
  isPayoutNetwork,
  type PayoutAccountRequestBody,
  type PayoutNetwork,
} from '@cashew/shared';
import { Banner, Button, Icon, Input, Select } from '../../components/ui';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { networkAddressHint, networkPlaceholder } from './sharedTexts';
import { checkAddress } from './wallet';
import './payout-wallets.css';

export interface WalletFormProps {
  /** Pre-fills the wallet name (e.g. from the legal name in verification). */
  defaultName?: string;
  defaultNetwork?: PayoutNetwork;
  /**
   * Receives the validated request (the address already in its canonical form). Resolve when it was saved; throw (an ApiError with `fields` is
   * mapped onto the inputs) to keep the form open. A resolved promise clears the typed address from memory, unless it resolves to `false`
   * (not saved yet, e.g. waiting for the password confirmation: keep what was typed).
   */
  onSubmit: (body: PayoutAccountRequestBody) => Promise<boolean | void>;
  onCancel?: () => void;
  submitLabel?: string;
}

/**
 * The payout wallet form shared by the verification wizard and Settings > Payouts: the network, the address, a name. It checks the address with the
 * very same function as the API (`normalizeAddress`) and says plainly that a wrong network loses the funds. Withdrawals are paid in USDT.
 */
export function WalletForm({ defaultName = '', defaultNetwork = 'tron', onSubmit, onCancel, submitLabel }: WalletFormProps) {
  const [network, setNetwork] = useState<PayoutNetwork>(defaultNetwork);
  const [name, setName] = useState(defaultName);
  const [address, setAddress] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const meta = PAYOUT_NETWORK_META[network];
  const check = checkAddress(network, address);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const parsed = validate(PayoutAccountRequestBodySchema, { network, address, name });
    if (parsed.errors) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    try {
      if ((await onSubmit(parsed.data)) === false) return;
      setAddress('');
    } catch (e) {
      if (isApiError(e) && e.fields) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  return (
    <form
      className="stack wallet-form"
      aria-label={t('Add a payout wallet')}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
      autoComplete="off"
    >
      {formError && <Banner tone="bad">{formError}</Banner>}
      <Select
        label={t('Network')}
        name="network"
        value={network}
        onChange={(e) => {
          if (isPayoutNetwork(e.target.value)) setNetwork(e.target.value);
          setErrors((x) => ({ ...x, network: '', address: '' }));
        }}
        options={PAYOUT_NETWORKS.map((n) => ({ value: n, label: PAYOUT_NETWORK_META[n].label }))}
        hint={t('Withdrawals are paid in USDT on the network you choose.')}
        required
      />
      <Input
        label={t('Wallet address')}
        name="address"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className="mono"
        placeholder={networkPlaceholder(network)}
        value={address}
        onChange={(e) => {
          setAddress(e.target.value);
          setErrors((x) => ({ ...x, address: '' }));
        }}
        error={errors.address || (check.state === 'invalid' ? check.message : undefined)}
        hint={
          <span className={check.state === 'valid' ? 'check-ok' : undefined}>
            {check.state === 'valid' && <Icon name="success" size={14} />}
            {check.state === 'valid' ? t('Looks like a valid {network} address.', { network: meta.name }) : networkAddressHint(network)}
          </span>
        }
        required
      />
      <Input
        label={t('Wallet name')}
        name="name"
        autoComplete="off"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setErrors((x) => ({ ...x, name: '' }));
        }}
        error={errors.name || undefined}
        hint={t('Only for you, to recognise it. For example “Main wallet”.')}
        required
      />
      <Banner tone="warn" title={t('Check the network before you save')}>
        {t(
          'Send and receive USDT on the same network. A wallet on another network cannot be recovered: funds sent to the wrong network are lost.',
        )}
      </Banner>
      <div className="row" style={{ gap: 8 }}>
        <Button type="submit" variant="primary" loading={pending} loadingLabel={t('Saving…')}>
          {submitLabel ?? t('Add wallet')}
        </Button>
        {onCancel && <Button onClick={onCancel}>{t('Cancel')}</Button>}
      </div>
    </form>
  );
}
