import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { Currency } from '@cashew/shared';
import { Banner, Button } from '../../components/ui';
import { currentLocale, t } from '../../i18n';
import { money } from '../../lib/format';
import { getStripe, stripeAppearance } from './stripe';

export interface StripeFormProps {
  id: string;
  publishableKey: string;
  clientSecret: string;
  amount: number;
  currency: Currency;
}

const isDark = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

/**
 * Stripe Payment Element (cards). Card data lives ONLY inside Stripe's iframes: this component never sees a card number, expiry or CVC.
 * The browser never decides the outcome: after `confirmPayment` the customer lands on /pay/:id/complete, which polls our own status endpoint.
 */
export function StripeForm(props: StripeFormProps) {
  const stripe = useMemo(() => getStripe(props.publishableKey), [props.publishableKey]);
  // Stripe's own fields and messages follow the language of the page too.
  const options = useMemo(
    () => ({
      clientSecret: props.clientSecret,
      appearance: stripeAppearance(isDark()),
      locale: currentLocale() === 'pt-BR' ? ('pt-BR' as const) : ('en' as const),
    }),
    [props.clientSecret],
  );
  const [failed, setFailed] = useState(false);
  // Stripe.js can fail to load (offline, content blocker): say so instead of leaving a dead, disabled button.
  useEffect(() => {
    let live = true;
    stripe.then(
      (s) => live && setFailed(!s),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [stripe]);
  if (failed)
    return (
      <Banner
        tone="bad"
        title={t('The secure payment form could not be loaded')}
        actions={
          <Button size="sm" onClick={() => window.location.reload()}>
            {t('Reload')}
          </Button>
        }
      >
        {t('Check your connection or disable content blockers for this page, then reload.')}
      </Banner>
    );
  return (
    <Elements stripe={stripe} options={options}>
      <PayForm {...props} />
    </Elements>
  );
}

function PayForm({ id, amount, currency }: StripeFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const busy = useRef(false); // synchronous guard: state updates are async, a double click can slip through

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || !ready || busy.current) return;
    busy.current = true;
    setSubmitting(true);
    setError(undefined);
    try {
      const { error: err } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: `${window.location.origin}/pay/${encodeURIComponent(id)}/complete` },
      });
      // Only reached on an immediate error (validation, decline): on success Stripe redirects to return_url.
      if (err) setError(err.message ?? t('The payment could not be completed. Please try again.'));
    } catch {
      setError(t('We could not reach the payment service. Check your connection and try again.'));
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  return (
    <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
      <PaymentElement
        onReady={() => setReady(true)}
        // Apple Pay and Google Pay are card payments made with a wallet: Stripe shows them only where the browser and the customer's wallet support them
        // (and, for Apple Pay, once the domain is registered). Nothing else changes: the same PaymentIntent, the same confirmation, the same webhook.
        options={{ layout: 'tabs', paymentMethodOrder: ['card'], wallets: { applePay: 'auto', googlePay: 'auto' } }}
      />
      <div aria-live="assertive" className="checkout-live">
        {error && (
          <Banner tone="bad" role="none">
            {error}
          </Banner>
        )}
      </div>
      <Button
        variant="primary"
        size="lg"
        block
        type="submit"
        disabled={!stripe || !elements || !ready}
        loading={submitting}
        loadingLabel={t('Processing payment')}
      >
        {t('Pay {amount}', { amount: money(amount, currency) })}
      </Button>
    </form>
  );
}
