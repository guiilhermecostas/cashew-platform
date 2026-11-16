import { PAYMENT_FILTER_METHODS, type PaymentFilterMethod } from '@cashew/shared';
import { t } from '../../i18n';
import { methodName } from './MethodLogo';

/** "Visa", "Mastercard", "Apple Pay", "Google Pay": the names the table shows. Legacy methods are listed in the table but not offered as filters. */
export const methodFilterLabel = (m: PaymentFilterMethod): string =>
  m === 'visa' || m === 'mastercard' ? methodName('card', m) : methodName(m);

export const methodFilterOptions = () => [
  { value: '', label: t('All methods') },
  ...PAYMENT_FILTER_METHODS.map((m) => ({ value: m, label: methodFilterLabel(m) })),
];
