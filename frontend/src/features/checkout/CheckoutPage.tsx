import { lazy, Suspense, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { CheckoutPublicDto } from '@cashew/shared';
import { Banner, Button, Icon, Segmented, Skeleton } from '../../components/ui';
import { CheckoutCard, Notice, Summary } from './parts';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { checkoutState, failureMessage, safeReturnUrl, useCheckout } from './api';
import { MbwayPanel } from './MbwayPanel';
import type { OfferedMethod } from '@cashew/shared';
import { SandboxForm } from './SandboxForm';
import { StripeForm } from './StripeForm';
import { TestCardsPanel } from './TestCardsPanel';

// Pix is for BRL links only: its panel (form, QR, code) is its own chunk, so card and MB WAY pages do not carry it.
const PixPanel = lazy(() => import('./PixPanel'));
import { t } from '../../i18n';

/** Public hosted checkout page: /pay/:id. */
export default function CheckoutPage() {
  const { id = '' } = useParams();
  const q = useCheckout(id);
  useDocumentTitle(q.data ? t('Pay {merchant}', { merchant: q.data.merchantName }) : t('Checkout'));

  if (q.isPending)
    return (
      <CheckoutCard>
        <div className="stack" aria-busy="true" aria-label={t('Loading checkout')}>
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
        title={t('Payment not found')}
        body={t('This payment link is not valid. Check the link you were given or contact the merchant.')}
      />
    ) : (
      <Notice
        icon="alert"
        title={t('We could not load this payment')}
        body={t('Check your connection and try again.')}
        action={
          <Button variant="primary" onClick={() => void q.refetch()} loading={q.isFetching}>
            {t('Try again')}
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
      <span>{t('Secure, encrypted card payment · Cash.ew')}</span>
    </p>
  );
}

function CheckoutBody({ c }: { c: CheckoutPublicDto }) {
  const navigate = useNavigate();
  const state = checkoutState(c);
  const test = c.mode === 'test';
  const offered = c.paymentMethods;
  // While the customer is being asked in their MB WAY app, or has a Pix code to pay, the choice is fixed (leaving the panel would lose the countdown).
  const waitingMbway = c.mbway?.status === 'awaiting_approval';
  const waitingPix = c.pix?.status === 'pending';
  const [chosen, setChosen] = useState<OfferedMethod>(offered.includes('card') ? 'card' : (offered[0] ?? 'card'));
  const method: OfferedMethod = waitingPix ? 'pix' : waitingMbway ? 'mbway' : offered.includes(chosen) ? chosen : (offered[0] ?? 'card');
  const choice: Array<{ value: OfferedMethod; label: string }> = offered.map((m) => ({
    value: m,
    label: m === 'card' ? t('Card') : m === 'mbway' ? 'MB WAY' : 'Pix',
  }));

  if (state === 'paid') {
    const back = safeReturnUrl(c.returnUrl);
    return (
      <Notice
        icon="success"
        title={t('Payment received')}
        body={t('{amount} paid to {merchant}. This payment has already been completed.', {
          amount: money(c.amount, c.currency),
          merchant: c.merchantName,
        })}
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
  if (state === 'expired')
    return (
      <Notice
        icon="alert"
        title={t('This payment link has expired')}
        body={t('Ask {merchant} for a new payment link.', { merchant: c.merchantName })}
      />
    );
  if (state === 'closed')
    return (
      <Notice
        icon="info"
        title={t('This payment is closed')}
        body={t('It can no longer be paid. Contact {merchant} if you need help.', { merchant: c.merchantName })}
      />
    );
  if (state === 'failed')
    return (
      <Notice
        icon="alert"
        title={t('Payment failed')}
        body={t('{reason} Ask {merchant} for a new payment link.', { reason: failureMessage(c.failureCode), merchant: c.merchantName })}
      />
    );

  // ready | retry: the customer can pay now
  const complete = () => navigate(`/pay/${encodeURIComponent(c.id)}/complete`);
  return (
    <CheckoutCard test={test}>
      <Summary c={c} />
      {offered.length > 1 && !waitingMbway && !waitingPix && (
        <Segmented label={t('Payment method')} value={method} onChange={setChosen} options={choice} />
      )}
      {method === 'pix' ? (
        <>
          <Suspense
            fallback={
              <div className="stack" aria-busy="true" aria-label={t('Loading checkout')}>
                <Skeleton height={38} />
                <Skeleton height={38} />
                <Skeleton height={38} />
              </div>
            }
          >
            <PixPanel c={c} onPaid={complete} />
          </Suspense>
          <p className="checkout-secure">
            <Icon name="lock" size={14} />
            <span>{t('Secure payment with Pix · Cash.ew')}</span>
          </p>
        </>
      ) : method === 'mbway' ? (
        <>
          <MbwayPanel c={c} onPaid={complete} />
          <p className="checkout-secure">
            <Icon name="lock" size={14} />
            <span>{t('Secure payment with MB WAY · Cash.ew')}</span>
          </p>
        </>
      ) : (
        <>
          {state === 'retry' && (
            <Banner tone="bad" title={t('Your last attempt failed')}>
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
