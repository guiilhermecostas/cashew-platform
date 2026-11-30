import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  emailSchema,
  normalizeBrMobile,
  normalizeBrTaxId,
  PIX_FAILURE_TEXT,
  type CheckoutPublicDto,
  type PixCheckoutDto,
} from '@cashew/shared';
import { Banner, Button, Input, Spinner } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { fetchCheckoutStatus, failureMessage, usePixStart } from './api';
import { clockLong, maskMobile, maskTaxId } from './pixFormat';
import { PixTestDocuments } from './PixTestDocuments';
import { useSecondsLeft } from './useSecondsLeft';
import { rich, t } from '../../i18n';

/** First checks come fast (the customer has just paid, or is about to), then they space out. The server decides the outcome: nothing is concluded in the browser. */
export const pollEvery = (updates: number): number => (updates < 40 ? 3000 : updates < 100 ? 6000 : 15_000);

/** A QR image is only shown when it really is a small inline image (the CSP allows `data:` images only). */
const QR_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

/** States in which money was received: the page hands over to the receipt. */
const RECEIVED = new Set<PixCheckoutDto['status']>(['paid', 'refund_requested', 'refunded', 'med']);

type Field = 'name' | 'taxId' | 'email' | 'phone';

/** Copy button with a text label and a polite confirmation; falls back to the old clipboard path where the new one is not available. */
function CopyCode({ value }: { value: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      } finally {
        ta.remove();
      }
    }
    setState(ok ? 'done' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2500);
  };
  return (
    <>
      <Button variant="primary" size="lg" block type="button" onClick={() => void copy()}>
        {state === 'done' ? t('Code copied') : t('Copy Pix code')}
      </Button>
      <span className="sr-only" role="status">
        {state === 'done'
          ? t('Pix code copied to clipboard')
          : state === 'failed'
            ? t('Could not copy. Select the code above and copy it.')
            : ''}
      </span>
    </>
  );
}

/**
 * Pay with Pix on the hosted page. Three steps, all server-driven:
 *  1. the customer gives their name, CPF or CNPJ (and e-mail when the link has none): the same checks the server makes; the server's answer is what counts;
 *  2. they get a code (QR + "copia e cola") and pay it in their bank app: this page shows the amount, a countdown and polls our status endpoint (never
 *     anything from the browser);
 *  3. an outcome: paid (the receipt page), or the code expired, with a new code on the same link.
 * No card field exists on this path. What the customer typed lives in this page's memory only: it is sent to ask for a code and is not kept by Cash.ew.
 */
export function PixPanel({ c, onPaid }: { c: CheckoutPublicDto; onPaid: () => void }) {
  const start = usePixStart(c.id);
  const [attempt, setAttempt] = useState<PixCheckoutDto | null>(c.pix);
  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const waiting = attempt?.status === 'pending';
  const expired = attempt?.status === 'expired';
  const received = !!attempt && RECEIVED.has(attempt.status);
  const heading = useRef<HTMLHeadingElement>(null);

  const status = useQuery({
    queryKey: ['checkout-status', c.id],
    queryFn: ({ signal }) => fetchCheckoutStatus(c.id, signal),
    enabled: waiting,
    staleTime: 0,
    gcTime: 0,
    // Paused while the tab is hidden; coming back to it checks at once.
    refetchInterval: (q) => (q.state.status === 'error' ? 10_000 : pollEvery(q.state.dataUpdateCount)),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
  // `onPaid` is a new function on every render of the page: effects read it through a ref, so they run when the DATA changes, not on every render.
  const paid = useRef(onPaid);
  paid.current = onPaid;
  // Answers that were fetched before the code on screen was made describe an older code: they are never applied to it.
  const madeAt = useRef(0);
  // The server's latest word replaces ours: paid → the receipt page; expired → a new code can be asked for.
  const { data: answer, dataUpdatedAt } = status;
  useEffect(() => {
    if (!answer || dataUpdatedAt <= madeAt.current) return;
    if (answer.status === 'succeeded' || answer.status === 'refunded') {
      paid.current();
      return;
    }
    if (answer.pix) setAttempt(answer.pix);
  }, [answer, dataUpdatedAt]);
  useEffect(() => {
    if (received) paid.current();
  }, [received]);
  useEffect(() => {
    if (waiting) heading.current?.focus(); // a screen reader announces the new step
  }, [waiting]);

  const left = useSecondsLeft(attempt?.expiresAt ?? null, waiting);
  // When the clock reaches zero, ask the server once instead of waiting for the next poll.
  const askedAtZero = useRef<string | null>(null);
  const refetchStatus = status.refetch;
  useEffect(() => {
    if (!waiting || !attempt || left > 0 || askedAtZero.current === attempt.expiresAt) return;
    askedAtZero.current = attempt.expiresAt;
    void refetchStatus();
  }, [waiting, attempt, left, refetchStatus]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (start.isPending) return;
    const next: Partial<Record<Field, string>> = {};
    const n = name.trim();
    const tax = normalizeBrTaxId(taxId);
    const mail = email.trim();
    const mobile = phone.trim() ? normalizeBrMobile(phone) : null;
    if (n.length < 2) next.name = t('Enter your full name');
    if (!tax) next.taxId = t('Enter a valid CPF or CNPJ');
    if (!c.hasCustomerEmail && !emailSchema.safeParse(mail).success) next.email = t('Enter a valid email address');
    if (phone.trim() && !mobile) next.phone = t('Enter a mobile number with area code, e.g. (11) 91234-5678');
    setErrors(next);
    setServerError(null);
    if (Object.keys(next).length > 0 || !tax) return;
    start.mutate(
      { name: n, taxId: tax.value, ...(!c.hasCustomerEmail ? { email: mail } : {}), ...(mobile ? { phone: mobile } : {}) },
      {
        onSuccess: (r) => {
          madeAt.current = Date.now();
          setAttempt(r);
        },
        onError: (err) => {
          if (isApiError(err)) {
            const has = (k: Field) => Object.keys(err.fields ?? {}).some((key) => key === k || key.endsWith(`.${k}`));
            setErrors({
              ...(has('name') ? { name: t('Check the name') } : {}),
              ...(has('taxId') ? { taxId: t('Check the CPF or CNPJ') } : {}),
              ...(has('email') ? { email: t('Check the email address') } : {}),
              ...(has('phone') ? { phone: t('Check the mobile number') } : {}),
            });
            setServerError(
              err.code === 'processor_unavailable' || err.code === 'payments_unavailable'
                ? t('Pix is temporarily unavailable. Please try again in a moment.')
                : err.code === 'rate_limited'
                  ? t('Too many attempts. Please wait a few minutes and try again.')
                  : err.message,
            );
          } else setServerError(t('We could not generate the Pix code. Please try again.'));
        },
      },
    );
  };

  if (waiting && attempt) {
    const qr = attempt.qrImage && QR_IMAGE.test(attempt.qrImage) ? attempt.qrImage : null;
    return (
      <div className="stack pix" role="group" aria-label={t('Pay with Pix')}>
        <div className="pix-wait" role="status" aria-live="polite">
          <Spinner />
          <h2 ref={heading} tabIndex={-1}>
            {t('Pay with Pix to finish')}
          </h2>
          <p className="muted">
            {rich(
              'Open your bank app, choose Pix and pay <b>{amount}</b> with the code below. This page updates by itself as soon as we receive the payment.',
              { b: (x) => <b className="num">{x}</b> },
              { amount: money(attempt.amount, 'BRL') },
            )}
          </p>
          <p
            className="pix-clock num"
            aria-label={left > 0 ? t('Time left: {time}', { time: clockLong(left) }) : t('Waiting for the final answer')}
          >
            {left > 0 ? t('{time} left to pay', { time: clockLong(left) }) : t('Waiting for the final answer…')}
          </p>
        </div>
        {attempt.copyPaste && (
          <div className="pix-code-box">
            <label className="field-label" htmlFor="pix-code">
              {t('Pix copy-and-paste code')}
            </label>
            <textarea
              id="pix-code"
              className="control mono pix-code"
              readOnly
              rows={4}
              value={attempt.copyPaste}
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
            />
            <CopyCode value={attempt.copyPaste} />
          </div>
        )}
        {qr && (
          <figure className="pix-qr-box">
            <img className="pix-qr" src={qr} alt={t('QR code to pay with Pix')} width={208} height={208} />
            <figcaption className="muted small">{t('Or scan this QR code with your bank app.')}</figcaption>
          </figure>
        )}
        <p className="muted small">{t('Do not close this page. If you already paid, wait a few seconds: it confirms by itself.')}</p>
      </div>
    );
  }

  if (received)
    return (
      <div className="stack pix" role="status" aria-live="polite">
        <div className="pix-wait">
          <Spinner />
          <h2>{t('Payment received')}</h2>
        </div>
      </div>
    );

  return (
    <form className="stack pix" onSubmit={submit} noValidate aria-label={t('Pay with Pix')}>
      {expired && (
        <div>
          <Banner tone="bad" title={t('The Pix code expired')}>
            {t('{reason} You can generate a new code.', {
              reason: attempt.failureCode ? t(PIX_FAILURE_TEXT[attempt.failureCode]) : failureMessage(null),
            })}
          </Banner>
        </div>
      )}
      <p className="muted small">
        {t(
          'Enter your details to get a Pix code. You pay it in your bank app, at any time of the day, and we confirm it here within seconds.',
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
        label={t('CPF or CNPJ')}
        name="taxId"
        inputMode="numeric"
        autoComplete="off"
        placeholder="000.000.000-00"
        value={taxId}
        onChange={(e) => setTaxId(maskTaxId(e.target.value))}
        error={errors.taxId}
        hint={t('Required to generate the Pix code. It is not kept by Cash.ew.')}
        required
        maxLength={18}
      />
      {!c.hasCustomerEmail && (
        <Input
          label={t('Email')}
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          required
          maxLength={254}
        />
      )}
      <Input
        label={t('Mobile phone (optional)')}
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="(11) 91234-5678"
        value={phone}
        onChange={(e) => setPhone(maskMobile(e.target.value))}
        error={errors.phone}
        maxLength={16}
      />
      <div aria-live="polite">
        {serverError && (
          <Banner tone="bad" title={t('Pix code not generated')}>
            {serverError}
          </Banner>
        )}
      </div>
      <Button variant="primary" size="lg" block type="submit" loading={start.isPending} loadingLabel={t('Generating the code')}>
        {expired ? t('Generate a new code') : t('Pay {amount} with Pix', { amount: money(c.amount, 'BRL') })}
      </Button>
      {c.mode === 'test' && <PixTestDocuments documents={c.pixTestDocuments} />}
    </form>
  );
}

export default PixPanel;
