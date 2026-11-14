import { useId, useState } from 'react';
import { formatPercentBps, type AdminFeePreviewQuery, type Currency, type PaymentMethod } from '@cashew/shared';
import { Badge, Card, CardBody, CardHeader, Input, Select } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useFeePreview } from './api';
import { METHOD_CHOICES, parseChargeAmount } from './feeForm';

const SOURCE: Record<'merchant' | 'default' | 'fallback', { label: string; tone: 'brand' | 'neutral' | 'warn' }> = {
  merchant: { label: 'Custom rate', tone: 'brand' },
  default: { label: 'Platform rate', tone: 'neutral' },
  fallback: { label: 'Built-in rate', tone: 'warn' },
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
  const params: AdminFeePreviewQuery | null =
    minor !== null && n >= 1 && n <= 24 ? { ...(accountId ? { accountId } : {}), method, currency, installments: n, amount: minor } : null;
  const q = useFeePreview(params);
  const r = q.data;
  const percentPart = r ? Math.floor((r.amount * r.percentBps + 5_000) / 10_000) : 0;

  return (
    <Card as="section" aria-label="Fee calculator">
      <CardHeader title="Fee calculator" subtitle="What a payment would be charged right now. Nothing is saved." level={2} />
      <CardBody>
        <div className="adm-filters">
          <Input
            label="Amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amount.trim() !== '' && minor === null ? 'Enter an amount from 0.01 to 999,999.99' : undefined}
          />
          <Select label="Method" options={CARD_METHODS} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} />
          <Select
            label="Currency"
            options={[
              { value: 'USD', label: 'USD' },
              { value: 'EUR', label: 'EUR' },
            ]}
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
          />
          <Input
            label="Installments"
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={installments}
            onChange={(e) => setInstallments(e.target.value.replace(/\D/g, ''))}
            error={installments !== '' && (n < 1 || n > 24) ? 'From 1 to 24' : undefined}
          />
        </div>
        <div id={`${id}-result`} role="status" aria-live="polite" aria-atomic="true" className="adm-fee-result">
          {params === null ? (
            <p className="muted">Enter an amount to see the fee.</p>
          ) : q.isError && !r ? (
            <p className="muted">{isApiError(q.error) ? q.error.message : 'We could not calculate this.'}</p>
          ) : r ? (
            <>
              <dl className="adm-kv">
                <div>
                  <dt>Fee</dt>
                  <dd>{money(r.fee, currency)}</dd>
                </div>
                <div>
                  <dt>The merchant receives</dt>
                  <dd>{money(r.net, currency)}</dd>
                </div>
                <div>
                  <dt>Rate applied</dt>
                  <dd>
                    <Badge tone={SOURCE[r.source].tone}>{SOURCE[r.source].label}</Badge>
                  </dd>
                </div>
              </dl>
              <p className="muted small">
                {formatPercentBps(r.percentBps)} of {money(r.amount, currency)} = {money(percentPart, currency)}
                {r.fixedAmount > 0 ? `, plus ${money(r.fixedAmount, currency)} fixed` : ''}
                {r.fee < percentPart + r.fixedAmount ? ' (a fee is never more than the payment)' : ''}.
              </p>
            </>
          ) : (
            <p className="muted">Calculating…</p>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
