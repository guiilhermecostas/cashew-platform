import { useState, type FormEvent } from 'react';
import {
  CURRENCIES,
  emailSchema,
  type CreateTestPaymentRequest,
  type Currency,
  type PaymentDto,
  type PaymentSessionDto,
} from '@cashew/shared';
import { AccountBlockedNotice } from '../../components/AccountBlockedNotice';
import { Banner, Button, Dialog, Input, Segmented, Select, useToast, CopyButton } from '../../components/ui';
import { t, tServer } from '../../i18n';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { useAuthedSession } from '../../lib/session';
import { checkoutHref } from '../../lib/url';
import { TestCardsPanel } from '../checkout/TestCardsPanel';
import { useCreatePaymentSession, useCreateTestPayment } from './api';
import { validatePaymentAmount } from './validation';

/** How the link can be paid. MB WAY (EUR only) adds 23% VAT on top of the amount, paid by the customer. */
type Methods = 'card' | 'mbway' | 'both';
const methodOptions = (): Array<{ value: Methods; label: string }> => [
  { value: 'card', label: t('Card') },
  { value: 'mbway', label: t('MB WAY') },
  { value: 'both', label: t('Card and MB WAY') },
];

type Outcome = CreateTestPaymentRequest['outcome'];
const outcomes = (): Array<{ value: Outcome; label: string }> => [
  { value: 'succeeded', label: t('Succeeds') },
  { value: 'failed', label: t('Fails') },
  { value: 'random', label: t('Random (90% succeed)') },
];

export interface CreatePaymentDialogProps {
  open: boolean;
  onClose: () => void;
  defaultCurrency?: Currency;
  onCreated?: (p: PaymentSessionDto | PaymentDto) => void;
}

/** "Create payment": makes a hosted-checkout session (and a shareable link) in the current mode. */
export function CreatePaymentDialog({ open, ...rest }: CreatePaymentDialogProps) {
  // Mounted only while open so every opening starts from a clean form.
  return open ? <Body {...rest} /> : null;
}

function Body({ onClose, defaultCurrency = 'USD', onCreated }: Omit<CreatePaymentDialogProps, 'open'>) {
  const { mode } = useMode();
  const test = mode === 'test';
  const blocked = useAuthedSession().account.blocked; // the server refuses a blocked account anyway (ADR-0016); this only says so up front
  const { toast } = useToast();
  const createSession = useCreatePaymentSession();
  const simulate = useCreateTestPayment();
  const [amount, setAmount] = useState('25.00');
  const [currency, setCurrency] = useState<Currency>(defaultCurrency);
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState<Outcome>('succeeded');
  const [methods, setMethods] = useState<Methods>('card');
  const offersMbway = currency === 'EUR' && methods !== 'card'; // MB WAY exists in EUR only
  const pix = currency === 'BRL'; // Pix is the only way to be paid in BRL, and BRL is the only currency Pix has
  const [amountError, setAmountError] = useState<string>();
  const [emailError, setEmailError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [created, setCreated] = useState<PaymentSessionDto | null>(null);
  const pending = createSession.isPending || simulate.isPending;

  /** Shared validation; returns the minor amount or null (and shows the errors). */
  const validate = (withEmail: boolean): number | null => {
    setFormError(undefined);
    const v = validatePaymentAmount(amount);
    setAmountError(v.ok ? undefined : v.message);
    let emailOk = true;
    if (withEmail && email.trim()) {
      const r = emailSchema.safeParse(email);
      emailOk = r.success;
      setEmailError(r.success ? undefined : tServer(r.error.issues[0]?.message ?? t('Enter a valid email address')));
    } else setEmailError(undefined);
    return v.ok && emailOk ? v.minor : null;
  };

  const onError = (err: unknown) => {
    if (isApiError(err) && err.fields?.amount) setAmountError(err.fields.amount);
    else if (isApiError(err) && err.fields?.customerEmail) setEmailError(err.fields.customerEmail);
    else setFormError(isApiError(err) ? err.message : t('Could not create the payment.'));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const minor = validate(true);
    if (minor === null) return;
    createSession.mutate(
      {
        mode,
        amount: minor,
        currency,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(email.trim() ? { customerEmail: email.trim() } : {}),
        ...(pix ? { paymentMethods: ['pix'] as const } : {}),
        ...(offersMbway ? { paymentMethods: methods === 'both' ? (['card', 'mbway'] as const) : (['mbway'] as const) } : {}),
      },
      {
        onSuccess: (s) => {
          setCreated(s);
          onCreated?.(s);
        },
        onError,
      },
    );
  };

  const addSimulated = () => {
    if (pending) return;
    const minor = validate(false);
    if (minor === null) return;
    simulate.mutate(
      { amount: minor, currency, outcome, ...(description.trim() ? { description: description.trim() } : {}) },
      {
        onSuccess: (p) => {
          toast({
            title: p.status === 'failed' ? t('Simulated payment added (failed)') : t('Simulated payment added'),
            description: `${money(p.amount, p.currency)} · ${p.id}`,
            tone: 'good',
          });
          onCreated?.(p);
          onClose();
        },
        onError,
      },
    );
  };

  if (created) return <Created session={created} test={test} onClose={onClose} onAnother={() => setCreated(null)} />;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('Create payment')}
      description={
        test
          ? t('Creates a checkout link your customer can pay. Test mode: no real money moves.')
          : t('Creates a checkout link your customer can pay with a card. Live mode: real money moves.')
      }
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            type="submit"
            form="create-payment-form"
            loading={createSession.isPending}
            loadingLabel={t('Creating payment')}
            disabled={blocked}
          >
            {t('Create payment link')}
          </Button>
        </>
      }
    >
      <form id="create-payment-form" className="stack" onSubmit={submit} noValidate>
        {blocked && <AccountBlockedNotice />}
        {formError && <Banner tone="bad">{formError}</Banner>}
        <div className="form-row form-row-seg">
          <Input
            label={t('Amount')}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amountError}
            hint={t('In major units, e.g. 25.00 (minimum 0.50)')}
            required
            data-autofocus
          />
          <div className="field">
            <span className="field-label">{t('Currency')}</span>
            <Segmented
              label={t('Currency')}
              value={currency}
              onChange={setCurrency}
              options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            />
          </div>
        </div>
        {pix && (
          <div className="field">
            <span className="field-label">{t('Payment methods')}</span>
            <span className="field-hint">
              {t(
                'In BRL your customers pay with Pix. They pay the amount you entered and you receive it, before fees. The checkout asks for their name and CPF or CNPJ.',
              )}
            </span>
          </div>
        )}
        {currency === 'EUR' && (
          <div className="field">
            <span className="field-label">{t('Payment methods')}</span>
            <Segmented label={t('Payment methods')} value={methods} onChange={setMethods} options={methodOptions()} />
            {offersMbway && (
              <span className="field-hint">
                {t(
                  'MB WAY (Portugal) adds 23% VAT on top of the amount; the customer pays it and you receive the amount you entered, before fees.',
                )}
              </span>
            )}
          </div>
        )}
        <Input
          label={t('Description')}
          name="description"
          autoComplete="off"
          maxLength={200}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          hint={t('Shown to the customer at checkout. Name the product you really sell.')}
        />
        <Input
          label={t('Customer email')}
          name="customerEmail"
          type="email"
          autoComplete="off"
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailError}
          hint={t('Optional')}
        />
        {test && !pix && (
          <details className="simulate">
            <summary>{t('Add a simulated payment instantly (no checkout)')}</summary>
            <div className="stack stack-3">
              <p className="muted small">
                {t(
                  'Skips the checkout page and records a payment right away, using the amount, currency and description above. Test mode only.',
                )}
              </p>
              <div className="row wrap" style={{ alignItems: 'flex-end' }}>
                <Select
                  label={t('Outcome')}
                  name="outcome"
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value as Outcome)}
                  options={outcomes()}
                />
                <Button onClick={addSimulated} loading={simulate.isPending} loadingLabel={t('Adding simulated payment')} disabled={blocked}>
                  {t('Add simulated payment')}
                </Button>
              </div>
            </div>
          </details>
        )}
      </form>
    </Dialog>
  );
}

function Created({
  session,
  test,
  onClose,
  onAnother,
}: {
  session: PaymentSessionDto;
  test: boolean;
  onClose: () => void;
  onAnother: () => void;
}) {
  const href = checkoutHref(session.checkoutUrl);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('Payment link ready')}
      description={
        test
          ? t('{amount} · Test mode. Share the link or open the checkout yourself.', { amount: money(session.amount, session.currency) })
          : t('{amount} · Live mode. Share the link or open the checkout yourself.', { amount: money(session.amount, session.currency) })
      }
      footer={
        <>
          <Button onClick={onAnother}>{t('Create another')}</Button>
          <Button variant="primary" onClick={onClose} data-autofocus>
            {t('Done')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <span className="field-label">{t('Checkout link')}</span>
          <div className="row copyable-row">
            <code className="mono copy-url" aria-label={t('Checkout link')}>
              {session.checkoutUrl}
            </code>
            <CopyButton value={href ?? session.checkoutUrl} label={t('Copy checkout link')} variant="secondary" />
          </div>
        </div>
        {href && (
          <a className="btn btn-primary" href={href} target="_blank" rel="noopener noreferrer">
            {t('Open checkout')}
          </a>
        )}
        <p className="muted small">
          {session.currency === 'BRL'
            ? t(
                'The Pix code is generated when the customer opens the link. It shows in Payments, under Pix, as pending until it is paid, and becomes a payment once it is.',
              )
            : t('The payment appears in Payments once the customer has paid (or the card is declined). Until then it is only a link.')}
        </p>
        {test && session.currency === 'BRL' && (
          <Banner tone="warn" title={t('Test mode — no real money moves')}>
            {t('On the checkout page, use one of the test CPF numbers listed there: it decides how the payment ends.')}
          </Banner>
        )}
        {test && session.currency !== 'BRL' && (
          <>
            <Banner tone="warn" title={t('Test mode — no real money moves')}>
              {t('Use a test card on the checkout page:')}
            </Banner>
            <TestCardsPanel limit={3} headingLevel={3} />
          </>
        )}
      </div>
    </Dialog>
  );
}
