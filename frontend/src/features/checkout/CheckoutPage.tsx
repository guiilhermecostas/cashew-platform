import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatMoney, type CheckoutPublicDto } from '@cashew/shared';
import { Banner, Button, Icon, Segmented, Skeleton } from '../../components/ui';
import { CheckoutCard, Notice, Summary } from './parts';
import { isApiError } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { checkoutState, failureMessage, safeReturnUrl, useCheckout } from './api';
import { MbwayPanel } from './MbwayPanel';
import { SandboxForm } from './SandboxForm';
import { StripeForm } from './StripeForm';
import { TestCardsPanel } from './TestCardsPanel';

/** Public hosted checkout page: /pay/:id. */
export default function CheckoutPage() {
  const { id = '' } = useParams();
  const q = useCheckout(id);
  useDocumentTitle(q.data ? `Pay ${q.data.merchantName}` : 'Checkout');

  if (q.isPending)
    return (
      <CheckoutCard>
        <div className="stack" aria-busy="true" aria-label="Loading checkout">
          <Skeleton width="40%" height={14} />
          <Skeleton width="60%" height={34} />
          <Skeleton height={120} />
          <Skeleton height={38} />
        </div>
      </CheckoutCard>
    );
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <Notice
        icon="alert"
        title="Payment not found"
        body="This payment link is not valid. Check the link you were given or contact the merchant."
      />
    ) : (
      <Notice
        icon="alert"
        title="We could not load this payment"
        body="Check your connection and try again."
        action={
          <Button variant="primary" onClick={() => void q.refetch()} loading={q.isFetching}>
            Try again
          </Button>
        }
      />
    );
  }
  return <CheckoutBody c={q.data} />;
}

function Secure() {
  return (
    <p className="checkout-secure">
      <Icon name="lock" size={14} />
      <span>Secure, encrypted card payment · Cash.ew</span>
    </p>
  );
}

function CheckoutBody({ c }: { c: CheckoutPublicDto }) {
  const navigate = useNavigate();
  const state = checkoutState(c);
  const test = c.mode === 'test';
  const both = c.paymentMethods.includes('card') && c.paymentMethods.includes('mbway');
  // While the customer is being asked in their MB WAY app the choice is fixed (leaving the panel would lose the countdown).
  const waitingMbway = c.mbway?.status === 'awaiting_approval';
  const [chosen, setChosen] = useState<'card' | 'mbway'>(c.paymentMethods.includes('card') ? 'card' : 'mbway');
  const method = waitingMbway ? 'mbway' : chosen;

  if (state === 'paid') {
    const back = safeReturnUrl(c.returnUrl);
    return (
      <Notice
        icon="success"
        title="Payment received"
        body={
          <>
            {formatMoney(c.amount, c.currency)} paid to {c.merchantName}. This payment has already been completed.
          </>
        }
        action={
          back ? (
            <a className="btn btn-primary" href={back} rel="noopener noreferrer">
              Return to merchant
            </a>
          ) : undefined
        }
      />
    );
  }
  if (state === 'expired')
    return <Notice icon="alert" title="This payment link has expired" body={`Ask ${c.merchantName} for a new payment link.`} />;
  if (state === 'closed')
    return (
      <Notice icon="info" title="This payment is closed" body={`It can no longer be paid. Contact ${c.merchantName} if you need help.`} />
    );
  if (state === 'failed')
    return (
      <Notice
        icon="alert"
        title="Payment failed"
        body={
          <>
            {failureMessage(c.failureCode)} Ask {c.merchantName} for a new payment link.
          </>
        }
      />
    );

  // ready | retry: the customer can pay now
  const complete = () => navigate(`/pay/${encodeURIComponent(c.id)}/complete`);
  return (
    <CheckoutCard test={test}>
      <Summary c={c} />
      {both && !waitingMbway && (
        <Segmented
          label="Payment method"
          value={method}
          onChange={setChosen}
          options={[
            { value: 'card', label: 'Card' },
            { value: 'mbway', label: 'MB WAY' },
          ]}
        />
      )}
      {method === 'mbway' ? (
        <>
          <MbwayPanel c={c} onPaid={complete} />
          <p className="checkout-secure">
            <Icon name="lock" size={14} />
            <span>Secure payment with MB WAY · Cash.ew</span>
          </p>
        </>
      ) : (
        <>
          {state === 'retry' && (
            <Banner tone="bad" title="Your last attempt failed">
              {failureMessage(c.failureCode)}
            </Banner>
          )}
          {c.gateway === 'sandbox' ? (
            <SandboxForm id={c.id} amount={c.amount} currency={c.currency} onDone={complete} />
          ) : (
            c.publishableKey &&
            c.clientSecret && (
              <StripeForm
                id={c.id}
                publishableKey={c.publishableKey}
                clientSecret={c.clientSecret}
                amount={c.amount}
                currency={c.currency}
              />
            )
          )}
          {test && c.gateway === 'stripe' && <TestCardsPanel cards={c.testCards} />}
          {c.gateway === 'stripe' && <Secure />}
        </>
      )}
    </CheckoutCard>
  );
}
