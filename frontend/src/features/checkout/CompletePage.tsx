import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Spinner } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { checkoutState, failureMessage, safeReturnUrl, useCheckout } from './api';
import { CheckoutCard, Notice } from './parts';
import { useStatusPolling } from './useStatusPolling';
import { rich, t } from '../../i18n';

/**
 * Return page after Stripe's redirect: /pay/:id/complete. The outcome comes ONLY from our status endpoint (which is fed by the
 * gateway webhook). Query parameters Stripe appends (`redirect_status`, `payment_intent*`) are deliberately ignored.
 */
export default function CompletePage() {
  const { id = '' } = useParams();
  useDocumentTitle(t('Payment status'));
  const details = useCheckout(id);
  const poll = useStatusPolling(id);
  const c = details.data;
  const settled = poll.phase === 'done';
  const refetch = details.refetch;
  // Once the result is known, re-read the session: "Try again" is only useful while the session can still be paid.
  useEffect(() => {
    if (settled) void refetch();
  }, [settled, refetch]);
  const amount = c ? money(c.amount, c.currency) : null;
  // Paid with MB WAY: the customer paid the base amount PLUS Portuguese VAT, so the thank-you page says what they were actually charged.
  const mbwayPaid = c?.mbway && c.mbway.status === 'succeeded' ? c.mbway : null;
  const paidAmount = c && mbwayPaid ? money(mbwayPaid.totalAmount, c.currency) : amount;
  const vatAmount = c && mbwayPaid ? money(mbwayPaid.vat.amount, c.currency) : null;

  if (details.isError && isApiError(details.error) && details.error.status === 404)
    return (
      <Notice
        icon="alert"
        title={t('Payment not found')}
        body={t('This payment link is not valid. Contact the merchant if you were charged.')}
      />
    );

  if (poll.phase === 'checking')
    return (
      <CheckoutCard test={c?.mode === 'test'}>
        <div className="checkout-notice" role="status" aria-live="polite">
          <Spinner />
          <h1>{t('Confirming your payment…')}</h1>
          <p className="muted">{t('This usually takes a few seconds. Please do not close this page.')}</p>
        </div>
      </CheckoutCard>
    );

  if (poll.phase === 'timeout')
    return (
      <Notice
        icon="info"
        title={t('Your payment is still processing')}
        body={
          c
            ? t(
                'We have not received the final result yet. You do not need to pay again: you will get a confirmation once it is complete from {merchant}.',
                {
                  merchant: c.merchantName,
                },
              )
            : t('We have not received the final result yet. You do not need to pay again: you will get a confirmation once it is complete.')
        }
        action={<Button onClick={() => window.location.reload()}>{t('Check again')}</Button>}
      />
    );

  const r = poll.result;
  if (r.status === 'failed')
    return (
      <Notice
        icon="alert"
        title={t('Payment failed')}
        body={
          amount
            ? t('{reason} No money was taken for {amount}.', { reason: failureMessage(r.failureCode), amount })
            : t('{reason} No money was taken.', { reason: failureMessage(r.failureCode) })
        }
        action={
          details.isFetching ? undefined : c && !['ready', 'retry'].includes(checkoutState(c)) ? (
            <p className="muted small">{t('Ask {merchant} for a new payment link.', { merchant: c.merchantName })}</p>
          ) : (
            <Link className="btn btn-primary" to={`/pay/${encodeURIComponent(id)}`}>
              {t('Try again')}
            </Link>
          )
        }
      />
    );

  const back = safeReturnUrl(r.returnUrl ?? c?.returnUrl);
  const bold = { b: (x: string) => <b className="num">{x}</b> };
  const success =
    c && paidAmount && vatAmount
      ? rich('<b>{amount}</b> (including {vat} VAT) was paid to {merchant}. A receipt may be sent by the merchant.', bold, {
          amount: paidAmount,
          vat: vatAmount,
          merchant: c.merchantName,
        })
      : c && paidAmount
        ? rich('<b>{amount}</b> was paid to {merchant}. A receipt may be sent by the merchant.', bold, {
            amount: paidAmount,
            merchant: c.merchantName,
          })
        : c
          ? t('Your payment was paid to {merchant}. A receipt may be sent by the merchant.', { merchant: c.merchantName })
          : t('Your payment was received. A receipt may be sent by the merchant.');
  return (
    <Notice
      icon="success"
      title={t('Payment successful')}
      body={success}
      action={
        back ? (
          <a className="btn btn-primary" href={back} rel="noopener noreferrer">
            {t('Return to merchant')}
          </a>
        ) : undefined
      }
    />
  );
}
