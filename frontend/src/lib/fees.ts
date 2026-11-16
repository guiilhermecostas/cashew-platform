import { formatPercentBps, type Currency, type FeeCurrency, type FeeMethod, type PaymentMethod } from '@cashew/shared';
import { METHOD_LABEL } from '../features/payments/meta';
import { money } from './format';
import { t } from '../i18n/runtime';

/** Words for fee rates, shared by the staff console and the merchant's own price list. Pure functions: nothing here touches the network. */

/** Basis points as the text of a percentage field: 290 → "2.9", 500 → "5", 0 → "0". */
export const bpsToText = (bps: number): string => String(Number((bps / 100).toFixed(2)));
/** Minor units as the text of an amount field: 30 → "0.30". */
export const minorToText = (minor: number): string => (minor / 100).toFixed(2);

export const methodLabel = (m: FeeMethod | PaymentMethod): string => (m === '*' ? t('Any method') : t(METHOD_LABEL[m]));
export const currencyLabel = (c: FeeCurrency): string => (c === '*' ? t('Any currency') : c);
/** 0 = any, 1 = a single payment, n = n installments. */
export const installmentsLabel = (n: number): string => (n === 0 ? t('Any') : n === 1 ? t('Single payment') : t('{n} installments', { n }));

/** "5 % + $1.00", "2.9 % + $0.30", "5 %", "$1.00", "No fee". The fixed part of a rule for every currency has no symbol. */
export function rateText(percentBps: number, fixedAmount: number, currency: FeeCurrency): string {
  const parts: string[] = [];
  if (percentBps > 0) parts.push(formatPercentBps(percentBps));
  if (fixedAmount > 0) parts.push(currency === '*' ? minorToText(fixedAmount) : money(fixedAmount, currency as Currency));
  return parts.length ? parts.join(' + ') : t('No fee');
}
