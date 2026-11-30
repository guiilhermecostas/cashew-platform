import { useId, useState } from 'react';
import {
  CURRENCIES,
  feeRulePairingProblem,
  formatPercentBps,
  type AdminFeePreviewQuery,
  type Currency,
  type PaymentMethod,
} from '@cashew/shared';
import { Badge, Card, CardBody, CardHeader, Input, Select } from '../../components/ui';
import { t, msg, tServer } from '../../i18n';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useFeePreview } from './api';
import { METHOD_CHOICES, parseChargeAmount } from './feeForm';

const SOURCE: Record<'merchant' | 'default' | 'fallback', { label: string; tone: 'brand' | 'neutral' | 'warn' }> = {
  merchant: { label: msg('Custom rate'), tone: 'brand' },
  default: { label: msg('Platform rate'), tone: 'neutral' },
  fallback: { label: msg('Built-in rate'), tone: 'warn' },
};
const CARD_METHODS = METHOD_CHOICES.filter((m) => m.value !== '*') as Array<{ value: PaymentMethod; label: string }>;

/**
 * A calculator: what a payment of an amount would be charged right now, for a merchant (or the platform rate). The server does the arithmetic with
 * the very code a real payment uses; this only asks and explains the result (percentage first, then the fixed amount).
 */
export function FeePreview({ accountId }: { accountId: string | null }) {
  const id = useId();
  const [amount, setAmount] = useState('100');
  const [method, setMethod] = useState<PaymentMethod>('card');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [installments, setInstallments] = useState('1');

  const minor = parseChargeAmount(amount);
  const n = /^\d{1,2}$/.test(installments) ? Number(installments) : 0;
  const pairing = feeRulePairingProblem(method, currency); // Pix is only charged in BRL, and BRL is only paid with Pix
  const params: AdminFeePreviewQuery | null =
    !pairing && minor !== null && n >= 1 && n <= 24
      ? { ...(accountId ? { accountId } : {}), method, currency, installments: n, amount: minor }
      : null;
  const q = useFeePreview(params);
  const r = q.data;
  const percentPart = r ? Math.floor((r.amount * r.percentBps + 5_000) / 10_000) : 0;
  let explanation = '';
  if (r) {
    const values = {
      percent: formatPercentBps(r.percentBps),
      amount: money(r.amount, currency),
      part: money(percentPart, currency),
      fixed: money(r.fixedAmount, currency),
    };
    const capped = r.fee < percentPart + r.fixedAmount;
    explanation =
      r.fixedAmount > 0
        ? capped
          ? t('{percent} of {amount} = {part}, plus {fixed} fixed (a fee is never more than the payment).', values)
          : t('{percent} of {amount} = {part}, plus {fixed} fixed.', values)
        : capped
          ? t('{percent} of {amount} = {part} (a fee is never more than the payment).', values)
          : t('{percent} of {amount} = {part}.', values);
  }

  return (
    <Card as="section" aria-label={t('Fee calculator')}>
      <CardHeader title={t('Fee calculator')} subtitle={t('What a payment would be charged right now. Nothing is saved.')} level={2} />
      <CardBody>
        <div className="adm-filters">
          <Input
            label={t('Amount')}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amount.trim() !== '' && minor === null ? t('Enter an amount from 0.01 to 999,999.99') : undefined}
          />
          <Select
            label={t('Method')}
            options={CARD_METHODS.map((o) => ({ ...o, label: t(o.label) }))}
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          />
          <Select
            label={t('Currency')}
            options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
            error={pairing ? tServer(pairing) : undefined}
          />
          <Input
            label={t('Installments')}
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={installments}
            onChange={(e) => setInstallments(e.target.value.replace(/\D/g, ''))}
            error={installments !== '' && (n < 1 || n > 24) ? t('From 1 to 24') : undefined}
          />
        </div>
        <div id={`${id}-result`} role="status" aria-live="polite" aria-atomic="true" className="adm-fee-result">
          {params === null ? (
            <p className="muted">{t('Enter an amount to see the fee.')}</p>
          ) : q.isError && !r ? (
            <p className="muted">{isApiError(q.error) ? q.error.message : t('We could not calculate this.')}</p>
          ) : r ? (
            <>
              <dl className="adm-kv">
                <div>
                  <dt>{t('Fee')}</dt>
                  <dd>{money(r.fee, currency)}</dd>
                </div>
                <div>
                  <dt>{t('The merchant receives')}</dt>
                  <dd>{money(r.net, currency)}</dd>
                </div>
                <div>
                  <dt>{t('Rate applied')}</dt>
                  <dd>
                    <Badge tone={SOURCE[r.source].tone}>{t(SOURCE[r.source].label)}</Badge>
                  </dd>
                </div>
              </dl>
              <p className="muted small">{explanation}</p>
            </>
          ) : (
            <p className="muted">{t('Calculating…')}</p>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
