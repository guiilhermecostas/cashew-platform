import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MBWAY_FAILURE_TEXT, mbwayVat, normalizeNif, normalizePtMobile, type CheckoutPublicDto, type MbwayDto } from '@cashew/shared';
import { Banner, Button, Input, Spinner } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { fetchCheckoutStatus, failureMessage, useMbwayStart } from './api';
import { MbwayTestNumbers } from './MbwayTestNumbers';
import { rich, t } from '../../i18n';

/** `m:ss` for the countdown. */
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** First checks come fast (the customer is looking at their phone), then they space out. The server decides the outcome: nothing is concluded in the browser. */
const pollEvery = (updates: number): number => (updates < 20 ? 3000 : 6000);

/** Seconds left until an ISO instant (never negative). */
function useSecondsLeft(iso: string | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active, iso]);
  return iso ? Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000)) : 0;
}

/** Amount + VAT = what the customer pays. The same numbers as the server's (`mbwayVat`); the server's answer replaces them once the request is made. */
function Breakdown({ amount, vat, total, currency }: { amount: number; vat: number; total: number; currency: 'EUR' }) {
  return (
    <dl className="mbway-breakdown" aria-label={t('What you pay')}>
      <div>
        <dt>{t('Amount')}</dt>
        <dd className="num">{money(amount, currency)}</dd>
      </div>
      <div>
        <dt>{t('VAT (23%)')}</dt>
        <dd className="num">{money(vat, currency)}</dd>
      </div>
      <div className="mbway-total">
        <dt>{t('Total to pay')}</dt>
        <dd className="num">{money(total, currency)}</dd>
      </div>
    </dl>
  );
}

/**
 * Pay with MB WAY on the hosted page. Three steps, all server-driven:
 *  1. the customer gives their name, Portuguese mobile number and NIF (the same checks the server makes; the server's answer is what counts);
 *  2. they are asked in their MB WAY app: this page shows the amount, a countdown, and polls our status endpoint (never anything from the browser);
 *  3. an outcome: paid (the receipt page), or not approved (declined, rejected, expired) with a new attempt on the same link.
 * No card field exists on this path. The NIF and the name are sent once and are not kept.
 */
export function MbwayPanel({ c, onPaid }: { c: CheckoutPublicDto; onPaid: () => void }) {
  const start = useMbwayStart(c.id);
  const [attempt, setAttempt] = useState<MbwayDto | null>(c.mbway);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [nif, setNif] = useState('');
  const [errors, setErrors] = useState<Partial<Record<'name' | 'phone' | 'taxId', string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const waiting = attempt?.status === 'awaiting_approval';
  const failed = attempt && !waiting && attempt.status !== 'succeeded';
  const heading = useRef<HTMLHeadingElement>(null);

  const status = useQuery({
    queryKey: ['checkout-status', c.id],
    queryFn: ({ signal }) => fetchCheckoutStatus(c.id, signal),
    enabled: waiting,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (q) => (q.state.status === 'error' ? 6000 : pollEvery(q.state.dataUpdateCount)),
    retry: false,
  });
  // The server's latest word replaces ours: approved → the receipt page; not approved → the failure step.
  useEffect(() => {
    const d = status.data;
    if (!d) return;
    if (d.status === 'succeeded' || d.status === 'refunded') {
      onPaid();
      return;
    }
    if (d.mbway) setAttempt(d.mbway);
  }, [status.data, onPaid]);
  useEffect(() => {
    if (waiting || failed) heading.current?.focus(); // a screen reader announces the new step
  }, [waiting, failed]);

  const left = useSecondsLeft(attempt?.expiresAt ?? null, !!waiting);
  const vat = mbwayVat(c.amount);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (start.isPending) return;
    const next: typeof errors = {};
    const n = name.trim();
    const p = normalizePtMobile(phone);
    const taxId = normalizeNif(nif);
    if (n.length < 2) next.name = t('Enter your full name');
    if (!p) next.phone = t('Enter a Portuguese mobile number, e.g. 912 345 678');
    if (!taxId) next.taxId = t('Enter a valid NIF (9 digits)');
    setErrors(next);
    setServerError(null);
    if (next.name || next.phone || next.taxId || !p || !taxId) return;
    start.mutate(
      { name: n, phone: p, taxId },
      {
        onSuccess: (r) => {
          setAttempt(r.mbway ?? null);
          setNif(''); // the NIF is not kept on this page once it has been sent
        },
        onError: (err) => {
          if (isApiError(err)) {
            const f = err.fields ?? {};
            setErrors({
              ...(f['phone'] || f['customer.phone'] || err.code === 'mbway_phone_invalid' ? { phone: t('Check the phone number') } : {}),
              ...(f['taxId'] || f['customer.taxId'] || err.code === 'mbway_tax_id_invalid' ? { taxId: t('Check the NIF') } : {}),
            });
            setServerError(
              err.code === 'processor_unavailable' ? t('MB WAY is temporarily unavailable. Please try again in a moment.') : err.message,
            );
          } else setServerError(t('We could not start the MB WAY payment. Please try again.'));
        },
      },
    );
  };

  if (waiting && attempt)
    return (
      <div className="stack mbway" role="status" aria-live="polite">
        <div className="mbway-wait">
          <Spinner />
          <h2 ref={heading} tabIndex={-1}>
            {t('Approve the payment in your MB WAY app')}
          </h2>
          <p className="muted">
            {rich(
              'We sent a request to <b>{phone}</b>. Open the MB WAY app and approve the payment of <b>{amount}</b>.',
              { b: (c) => <b className="num">{c}</b> },
              { phone: attempt.phone, amount: money(attempt.totalAmount, 'EUR') },
            )}
          </p>
          <p
            className="mbway-clock num"
            aria-label={left > 0 ? t('Time left: {time}', { time: clock(left) }) : t('Waiting for the final answer')}
          >
            {left > 0 ? t('{time} left to approve', { time: clock(left) }) : t('Waiting for the final answer…')}
          </p>
        </div>
        <Breakdown amount={attempt.amount} vat={attempt.vat.amount} total={attempt.totalAmount} currency="EUR" />
        <p className="muted small">{t('Do not close this page. It updates by itself as soon as you approve.')}</p>
      </div>
    );

  return (
    <form className="stack mbway" onSubmit={submit} noValidate aria-label={t('Pay with MB WAY')}>
      {failed && (
        <div>
          <Banner tone="bad" title={t('The payment was not completed')}>
            {t('{reason} No money was taken. You can try again.', {
              reason: attempt.failureCode
                ? MBWAY_FAILURE_TEXT[attempt.failureCode]
                  ? t(MBWAY_FAILURE_TEXT[attempt.failureCode])
                  : failureMessage(attempt.failureCode)
                : failureMessage(null),
            })}
          </Banner>
        </div>
      )}
      <p className="muted small">
        {t(
          'Enter the phone number of your MB WAY account. We send a request to the app on your phone and you approve it there. You need a Portuguese mobile number.',
        )}
      </p>
      <Input
        label={t('Full name')}
        name="name"
        autoComplete="name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
        required
        maxLength={80}
      />
      <Input
        label={t('MB WAY phone number')}
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="912 345 678"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        error={errors.phone}
        hint={t('Portuguese mobile number (starts with 91, 92, 93 or 96)')}
        required
        maxLength={20}
      />
      <Input
        label={t('NIF (tax number)')}
        name="taxId"
        inputMode="numeric"
        autoComplete="off"
        placeholder="123 456 789"
        value={nif}
        onChange={(e) => setNif(e.target.value)}
        error={errors.taxId}
        hint={t('9 digits. Required by MB WAY. It is sent once and not kept by Cash.ew.')}
        required
        maxLength={16}
      />
      <Breakdown amount={c.amount} vat={vat.vat} total={vat.total} currency="EUR" />
      <div aria-live="polite">
        {serverError && (
          <Banner tone="bad" title={t('MB WAY payment not started')}>
            {serverError}
          </Banner>
        )}
      </div>
      <Button variant="primary" size="lg" block type="submit" loading={start.isPending} loadingLabel={t('Sending the request')}>
        {failed ? t('Try again') : t('Pay {amount} with MB WAY', { amount: money(vat.total, 'EUR') })}
      </Button>
      {c.mode === 'test' && <MbwayTestNumbers numbers={c.mbwayTestNumbers} />}
    </form>
  );
}
