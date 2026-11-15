import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatMoney } from '@cashew/shared';
import { Button, Spinner } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { checkoutState, failureMessage, safeReturnUrl, useCheckout } from './api';
import { CheckoutCard, Notice } from './parts';
import { useStatusPolling } from './useStatusPolling';

/**
 * Return page after Stripe's redirect: /pay/:id/complete. The outcome comes ONLY from our status endpoint (which is fed by the
 * gateway webhook). Query parameters Stripe appends (`redirect_status`, `payment_intent*`) are deliberately ignored.
 */
export default function CompletePage() {
  const { id = '' } = useParams();
  useDocumentTitle('Payment status');
  const details = useCheckout(id);
  const poll = useStatusPolling(id);
  const c = details.data;
  const settled = poll.phase === 'done';
  const refetch = details.refetch;
  // Once the result is known, re-read the session: "Try again" is only useful while the session can still be paid.
  useEffect(() => {
    if (settled) void refetch();
  }, [settled, refetch]);
  const amount = c ? formatMoney(c.amount, c.currency) : null;
  // Paid with MB WAY: the customer paid the base amount PLUS Portuguese VAT, so the thank-you page says what they were actually charged.
  const mbwayPaid = c?.mbway && c.mbway.status === 'succeeded' ? c.mbway : null;
  const paidAmount = c && mbwayPaid ? formatMoney(mbwayPaid.totalAmount, c.currency) : amount;
  const vatNote = c && mbwayPaid ? ` (including ${formatMoney(mbwayPaid.vat.amount, c.currency)} VAT)` : '';

  if (details.isError && isApiError(details.error) && details.error.status === 404)
    return (
      <Notice icon="alert" title="Payment not found" body="This payment link is not valid. Contact the merchant if you were charged." />
    );

  if (poll.phase === 'checking')
    return (
      <CheckoutCard test={c?.mode === 'test'}>
        <div className="checkout-notice" role="status" aria-live="polite">
          <Spinner />
          <h1>Confirming your payment…</h1>
          <p className="muted">This usually takes a few seconds. Please do not close this page.</p>
        </div>
      </CheckoutCard>
    );

  if (poll.phase === 'timeout')
    return (
      <Notice
        icon="info"
        title="Your payment is still processing"
        body={
          <>
            We have not received the final result yet. You do not need to pay again: you will get a confirmation once it is complete
            {c ? ` from ${c.merchantName}` : ''}.
          </>
        }
        action={<Button onClick={() => window.location.reload()}>Check again</Button>}
      />
    );

  const r = poll.result;
  if (r.status === 'failed')
    return (
      <Notice
        icon="alert"
        title="Payment failed"
        body={
          <>
            {failureMessage(r.failureCode)} No money was taken{amount ? ` for ${amount}` : ''}.
          </>
        }
        action={
          details.isFetching ? undefined : c && !['ready', 'retry'].includes(checkoutState(c)) ? (
            <p className="muted small">Ask {c.merchantName} for a new payment link.</p>
          ) : (
            <Link className="btn btn-primary" to={`/pay/${encodeURIComponent(id)}`}>
              Try again
            </Link>
          )
        }
      />
    );

  const back = safeReturnUrl(r.returnUrl ?? c?.returnUrl);
  return (
    <Notice
      icon="success"
      title="Payment successful"
      body={
        <>
          {paidAmount ? <b className="num">{paidAmount}</b> : 'Your payment'}
          {vatNote}
          {c ? ` was paid to ${c.merchantName}.` : ' was received.'} A receipt may be sent by the merchant.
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
