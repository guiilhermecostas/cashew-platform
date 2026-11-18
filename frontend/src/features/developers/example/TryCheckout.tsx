import { useMemo, useState } from 'react';
import { MBWAY_TEST_NUMBERS, mbwayVat } from '@cashew/shared';
import { AccountBlockedNotice } from '../../../components/AccountBlockedNotice';
import { Banner, Button, Card, CardBody, CardHeader, CodeBlock, Segmented } from '../../../components/ui';
import { rich, t } from '../../../i18n';
import { useAccess } from '../../../lib/access';
import { isApiError } from '../../../lib/api';
import { money } from '../../../lib/format';
import { useMode } from '../../../lib/mode';
import { useAuthedSession } from '../../../lib/session';
import { checkoutHref } from '../../../lib/url';
import { TestCardsPanel } from '../../checkout/TestCardsPanel';
import { useCreatePaymentSession } from '../../payments/api';
import { useDocsPlacement } from '../docs/context';
import { MBWAY_TEST_CUSTOMER, sampleRequest, type MbwayChoice, type VariantId } from './variants';

const B = (c: string) => <b>{c}</b>;
const C = (c: string) => <code className="mono">{c}</code>;

/** Where the sign-in page sends people back to: the Example project tab of the dashboard, on the same example. */
const signInHref = (variant: VariantId) => `/login?next=${encodeURIComponent(`/developers?tab=example&checkout=${variant}`)}`;

/** A checkout address we are willing to open: http(s) only (the shared helper) and a hosted-checkout path. */
function safeCheckout(url: string): string | null {
  const href = checkoutHref(url);
  return href && new URL(href).pathname.startsWith('/pay/') ? href : null;
}

/** What went wrong, in words a person can act on. */
function failure(err: unknown): string {
  if (!isApiError(err)) return t('The test payment link could not be created. Try again.');
  if (err.status === 429 || err.code === 'rate_limited')
    return err.retryAfter
      ? t('Too many attempts. Wait {seconds} seconds and try again.', { seconds: err.retryAfter })
      : t('Too many attempts. Wait a minute and try again.');
  if (err.code === 'forbidden') return t('Your role cannot create payments. Ask the account owner for the Create payments permission.');
  if (err.code === 'payments_unavailable' || err.code === 'processor_unavailable' || err.status === 503)
    return t('This payment method is not available right now. Try again in a moment, or contact support if it continues.');
  return err.message; // network trouble, a blocked account, a validation message: the server's own words (already in the language)
}

/** "Try this checkout in test mode": the request that is sent, what the customer sees, and (signed in, test mode) a button that makes it. */
export function TryCheckout({ variant }: { variant: VariantId }) {
  const publicPage = useDocsPlacement() === 'public';
  return (
    <Card as="section" aria-labelledby="example-try">
      <CardHeader
        title={<span id="example-try">{t('Try this checkout in test mode')}</span>}
        subtitle={t('Creates a test payment link in your account and opens the Cash.ew checkout in a new tab. No real money moves.')}
      />
      <CardBody>{publicPage ? <PublicTry key={variant} variant={variant} /> : <AppTry key={variant} variant={variant} />}</CardBody>
    </Card>
  );
}

/** Not signed in (the public documentation): everything is shown, nothing is sent. The action is a sign-in link. */
function PublicTry({ variant }: { variant: VariantId }) {
  const [choice, setChoice] = useState<MbwayChoice>('mbway');
  return (
    <div className="example-try stack stack-3">
      <Details variant={variant} choice={choice} onChoice={setChoice} />
      <div className="example-try-actions">
        <a className="btn btn-primary" href={signInHref(variant)}>
          {t('Sign in to try it in test mode')}
        </a>
        <span className="muted small">{t('It needs a Cash.ew account. Nothing is sent from this page.')}</span>
      </div>
    </div>
  );
}

function AppTry({ variant }: { variant: VariantId }) {
  const { mode } = useMode();
  const mayCreate = useAccess().can('payments:create');
  const blocked = useAuthedSession().account.blocked;
  const create = useCreatePaymentSession();
  const [choice, setChoice] = useState<MbwayChoice>('mbway');
  const [error, setError] = useState<string>();
  const [href, setHref] = useState<string | null>(null);
  const request = useMemo(() => sampleRequest(variant, choice), [variant, choice]);
  const test = mode === 'test';
  const enabled = test && mayCreate && !blocked;

  const run = () => {
    if (!enabled || create.isPending) return;
    setError(undefined);
    setHref(null);
    // Always a TEST session: `mode: "test"` is part of the request shown above. The signed-in session makes the call; no key is involved.
    create.mutate(request, {
      onSuccess: (session) => {
        const link = safeCheckout(session.checkoutUrl);
        if (!link) return setError(t('The checkout address was not valid, so it was not opened.'));
        setHref(link);
        window.open(link, '_blank', 'noopener,noreferrer');
      },
      onError: (err) => setError(failure(err)),
    });
  };

  return (
    <div className="example-try stack stack-3">
      {!test && (
        <Banner tone="info" title={t('Test mode only')} role="none">
          {rich(
            'The example checkouts work only in test mode. Use the Test / Live switch in the header to go back to <b>Test</b>: nothing is ever created in live mode from this page.',
            { b: B },
          )}
        </Banner>
      )}
      {blocked && <AccountBlockedNotice />}
      {test && !mayCreate && (
        <p className="muted small">
          {t('Your role cannot create payments, so this button is off. Ask the account owner for the Create payments permission.')}
        </p>
      )}
      <Details variant={variant} choice={choice} onChoice={setChoice} />
      <div className="example-try-actions">
        <Button
          variant="primary"
          onClick={run}
          disabled={!enabled}
          loading={create.isPending}
          loadingLabel={t('Creating the test payment link')}
        >
          {t('Open the test checkout')}
        </Button>
      </div>
      <div aria-live="polite" className="stack stack-3">
        {error && (
          <Banner tone="bad" title={t('Could not open the test checkout')}>
            {error}
          </Banner>
        )}
        {href && (
          <Banner tone="good" title={t('Test payment link created')}>
            {rich(
              'The checkout should have opened in a new tab. If it did not, <open>open the checkout</open>. The payment appears in Payments (Test) once someone pays it.',
              {
                open: (c) => (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {c}
                  </a>
                ),
              },
            )}
          </Banner>
        )}
      </div>
    </div>
  );
}

/** The request and the notes on what the customer will see: the same on both sides. */
function Details({ variant, choice, onChoice }: { variant: VariantId; choice: MbwayChoice; onChoice: (c: MbwayChoice) => void }) {
  const request = useMemo(() => sampleRequest(variant, choice), [variant, choice]);
  const json = JSON.stringify(request, null, 2);
  return (
    <>
      {variant === 'mbway' && (
        <div className="field">
          <span className="field-label">{t('Payment methods on the checkout')}</span>
          <Segmented
            label={t('Payment methods on the checkout')}
            value={choice}
            onChange={onChoice}
            options={[
              { value: 'mbway', label: t('MB WAY only') },
              { value: 'card,mbway', label: t('Card or MB WAY') },
            ]}
          />
          <span className="field-hint">
            {choice === 'mbway'
              ? t('The request carries the sample customer, with the test number that gets approved.')
              : t('The customer chooses on the checkout and types their phone number and NIF there. Use a test number from the list.')}
          </span>
        </div>
      )}
      <div className="stack stack-2">
        <p className="small">
          {rich(
            'The request that is sent: <code>POST /api/payment-sessions</code>, made with your signed-in session (no API key). Your example server sends this same body, without <code>mode</code>, to <code>POST /v1/payment-sessions</code> with your secret key.',
            { code: C },
          )}
        </p>
        <CodeBlock code={`POST /api/payment-sessions\n${json}`} label={t('Copy the request')} preLabel={t('The request that is sent')} />
      </div>
      <WhatYouWillSee variant={variant} />
    </>
  );
}

function WhatYouWillSee({ variant }: { variant: VariantId }) {
  const { vat, total } = mbwayVat(1200);
  return (
    <div className="stack stack-2" role="group" aria-label={t('What you will see')}>
      <h3 className="example-sub">{t('What you will see')}</h3>
      {variant !== 'mbway' ? (
        <>
          <ul className="example-list">
            {variant === 'wallets' ? (
              <>
                <li>{t('Safari (iPhone, iPad or Mac) with a card in Apple Wallet: an Apple Pay button above the card form.')}</li>
                <li>{t('Chrome with a card saved in your Google account: a Google Pay button above the card form.')}</li>
                <li>{t('Any other browser or device: the card form only. That is correct, not a bug.')}</li>
                <li>{t('A Simulated checkout has no card form, so it has no wallet buttons either.')}</li>
              </>
            ) : (
              <>
                <li>
                  {rich('The card form. Pay with the test card <code>4242 4242 4242 4242</code> (any future expiry, any CVC and ZIP).', {
                    code: C,
                  })}
                </li>
                <li>
                  {t('In some test environments the checkout is a Simulated checkout instead: pick an outcome rather than typing a card.')}
                </li>
              </>
            )}
            <li>{t('Other test cards simulate declines and 3-D Secure; they are listed below.')}</li>
          </ul>
          <TestCardsPanel limit={3} headingLevel={4} />
        </>
      ) : (
        <>
          <ul className="example-list">
            <li>
              {t(
                'Cash.ew asks the customer in the MB WAY app right away. In test mode nothing is sent to a phone: the checkout says "Approve in the MB WAY app" and the test number decides the outcome.',
              )}
            </li>
            <li>
              {rich(
                'With <code>{phone}</code> in the request the payment is approved after about 5 seconds. The other test numbers simulate a decline, no answer, a rejection and an MB WAY outage. The test NIF is <code>{nif}</code>.',
                { code: C },
                { phone: MBWAY_TEST_CUSTOMER.phone, nif: MBWAY_TEST_CUSTOMER.taxId },
              )}
            </li>
            <li>
              {t('The customer pays {total} (the price {price} plus 23% VAT {vat}). You receive {price}.', {
                total: money(total, 'EUR'),
                price: money(1200, 'EUR'),
                vat: money(vat, 'EUR'),
              })}
            </li>
          </ul>
          <dl className="example-numbers">
            {MBWAY_TEST_NUMBERS.map((n) => (
              <div key={n.phone}>
                <dt>
                  <code className="mono">{n.phone}</code>
                </dt>
                <dd>
                  {t(n.outcome)} <span className="muted">({t(n.timing)})</span>
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}
