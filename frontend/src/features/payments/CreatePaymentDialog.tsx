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
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { useAuthedSession } from '../../lib/session';
import { TestCardsPanel } from '../checkout/TestCardsPanel';
import { useCreatePaymentSession, useCreateTestPayment } from './api';
import { validatePaymentAmount } from './validation';

/** How the link can be paid. MB WAY (EUR only) adds 23% VAT on top of the amount, paid by the customer. */
type Methods = 'card' | 'mbway' | 'both';
const METHOD_OPTIONS: Array<{ value: Methods; label: string }> = [
  { value: 'card', label: 'Card' },
  { value: 'mbway', label: 'MB WAY' },
  { value: 'both', label: 'Card and MB WAY' },
];

type Outcome = CreateTestPaymentRequest['outcome'];
const OUTCOMES: Array<{ value: Outcome; label: string }> = [
  { value: 'succeeded', label: 'Succeeds' },
  { value: 'failed', label: 'Fails' },
  { value: 'random', label: 'Random (90% succeed)' },
];

export interface CreatePaymentDialogProps {
  open: boolean;
  onClose: () => void;
  defaultCurrency?: Currency;
  onCreated?: (p: PaymentSessionDto | PaymentDto) => void;
}

/** Absolute http(s) link for the checkout page; relative paths are resolved against this origin. Anything else is rejected. */
export function checkoutHref(url: string): string | null {
  try {
    const u = new URL(url, window.location.origin);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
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
      setEmailError(r.success ? undefined : (r.error.issues[0]?.message ?? 'Enter a valid email address'));
    } else setEmailError(undefined);
    return v.ok && emailOk ? v.minor : null;
  };

  const onError = (err: unknown) => {
    if (isApiError(err) && err.fields?.amount) setAmountError(err.fields.amount);
    else if (isApiError(err) && err.fields?.customerEmail) setEmailError(err.fields.customerEmail);
    else setFormError(isApiError(err) ? err.message : 'Could not create the payment.');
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
            title: p.status === 'failed' ? 'Simulated payment added (failed)' : 'Simulated payment added',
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
      title="Create payment"
      description={
        test
          ? 'Creates a checkout link your customer can pay. Test mode: no real money moves.'
          : 'Creates a checkout link your customer can pay with a card. Live mode: real money moves.'
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            type="submit"
            form="create-payment-form"
            loading={createSession.isPending}
            loadingLabel="Creating payment"
            disabled={blocked}
          >
            Create payment link
          </Button>
        </>
      }
    >
      <form id="create-payment-form" className="stack" onSubmit={submit} noValidate>
        {blocked && <AccountBlockedNotice />}
        {formError && <Banner tone="bad">{formError}</Banner>}
        <div className="form-row form-row-seg">
          <Input
            label="Amount"
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amountError}
            hint="In major units, e.g. 25.00 (minimum 0.50)"
            required
            data-autofocus
          />
          <div className="field">
            <span className="field-label">Currency</span>
            <Segmented label="Currency" value={currency} onChange={setCurrency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
          </div>
        </div>
        {currency === 'EUR' && (
          <div className="field">
            <span className="field-label">Payment methods</span>
            <Segmented label="Payment methods" value={methods} onChange={setMethods} options={METHOD_OPTIONS} />
            {offersMbway && (
              <span className="field-hint">
                MB WAY (Portugal) adds 23% VAT on top of the amount; the customer pays it and you receive the amount you entered, before
                fees.
              </span>
            )}
          </div>
        )}
        <Input
          label="Description"
          name="description"
          autoComplete="off"
          maxLength={200}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          hint="Optional. Shown to the customer at checkout."
        />
        <Input
          label="Customer email"
          name="customerEmail"
          type="email"
          autoComplete="off"
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailError}
          hint="Optional"
        />
        {test && (
          <details className="simulate">
            <summary>Add a simulated payment instantly (no checkout)</summary>
            <div className="stack stack-3">
              <p className="muted small">
                Skips the checkout page and records a payment right away, using the amount, currency and description above. Test mode only.
              </p>
              <div className="row wrap" style={{ alignItems: 'flex-end' }}>
                <Select
                  label="Outcome"
                  name="outcome"
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value as Outcome)}
                  options={OUTCOMES}
                />
                <Button onClick={addSimulated} loading={simulate.isPending} loadingLabel="Adding simulated payment" disabled={blocked}>
                  Add simulated payment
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
      title="Payment link ready"
      description={`${money(session.amount, session.currency)} · ${test ? 'Test mode' : 'Live mode'}. Share the link or open the checkout yourself.`}
      footer={
        <>
          <Button onClick={onAnother}>Create another</Button>
          <Button variant="primary" onClick={onClose} data-autofocus>
            Done
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <span className="field-label">Checkout link</span>
          <div className="row copyable-row">
            <code className="mono copy-url" aria-label="Checkout link">
              {session.checkoutUrl}
            </code>
            <CopyButton value={href ?? session.checkoutUrl} label="Copy checkout link" variant="secondary" />
          </div>
        </div>
        {href && (
          <a className="btn btn-primary" href={href} target="_blank" rel="noopener noreferrer">
            Open checkout
          </a>
        )}
        <p className="muted small">
          The payment appears in Payments once the customer has paid (or the card is declined). Until then it is only a link.
        </p>
        {test && (
          <>
            <Banner tone="warn" title="Test mode — no real money moves">
              Use a test card on the checkout page:
            </Banner>
            <TestCardsPanel limit={3} headingLevel={3} />
          </>
        )}
      </div>
    </Dialog>
  );
}
