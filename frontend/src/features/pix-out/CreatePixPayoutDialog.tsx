import { useMemo, useRef, useState, type FormEvent } from 'react';
import { parseMajorToMinor, quotePixPayout, type Mode } from '@cashew/shared';
import { AccountBlockedNotice } from '../../components/AccountBlockedNotice';
import { Banner, Button, Dialog, Input, LinkButton, Select, useToast } from '../../components/ui';
import { rich, t } from '../../i18n';
import { formatDateTime, money } from '../../lib/format';
import { useAuthedSession } from '../../lib/session';
import { useCreatePayout, usePayoutReadiness } from '../balances/api';
import { classifyPayoutError, type PayoutFailure } from '../balances/payoutErrors';
import { ReauthDialog } from '../balances/ReauthDialog';
import { minorToMajor } from '../payments/money';
import { usePixTerms } from './api';
import './pix-out.css';

export interface CreatePixPayoutDialogProps {
  open: boolean;
  onClose: () => void;
  /** Available BRL balance in centavos; the withdrawal (amount + fee) cannot exceed it. */
  available: number;
  mode: Mode;
}

const SIX = /^\d{6}$/;
const bold = (c: string) => <b>{c}</b>;
/** A new, unguessable key for ONE withdrawal request (`Idempotency-Key`: 16-64 characters of A-Z a-z 0-9 _ -). */
const newKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `k${Date.now()}${Math.random().toString(36).slice(2, 12)}`;

export function CreatePixPayoutDialog({ open, ...rest }: CreatePixPayoutDialogProps) {
  return open ? <PixWithdrawFlow {...rest} /> : null;
}

/**
 * Withdraw BRL to a Pix key (ADR-0034). The person types what the RECIPIENT must receive; the flat fee is added on top, and the dialog shows both and the total
 * that leaves the balance BEFORE they confirm (the same `quotePixPayout` the server uses). A live request needs an approved Pix key and a fresh authenticator code,
 * re-confirms the password when the server asks, and keeps one Idempotency-Key per request so a retry can never send the money twice.
 */
function PixWithdrawFlow({ onClose, available, mode }: Omit<CreatePixPayoutDialogProps, 'open'>) {
  const { toast } = useToast();
  const create = useCreatePayout();
  const live = mode === 'live';
  const readiness = usePayoutReadiness(mode);
  const termsQ = usePixTerms();
  const terms = termsQ.data;
  const { blocked: accountBlocked, faceCheckPending } = useAuthedSession().account;
  const keys = (readiness.data?.payoutAccounts ?? []).filter((a) => a.kind === 'pix' && a.status === 'approved');
  const checking = live && readiness.isLoading;
  const open = live && readiness.data ? readiness.data.requirements.filter((r) => r.required && !r.met && r.id !== 'payout_account') : [];
  const paused = live && terms?.pausedUntil ? terms.pausedUntil : null;
  const noKey = live && !checking && !readiness.isError && !!readiness.data && keys.length === 0;
  const blockedBy = accountBlocked
    ? undefined
    : faceCheckPending
      ? t('Withdrawals are paused until you finish the face verification we e-mailed you.')
      : checking
        ? t('Checking your withdrawal requirements…')
        : open.length
          ? t('Verify your identity and turn on two-factor authentication to withdraw in live mode.')
          : paused
            ? t('Withdrawals are paused until {date}.', { date: formatDateTime(paused) })
            : noKey
              ? t('Add a Pix key in Settings and wait for it to be approved.')
              : undefined;

  const [amount, setAmount] = useState('');
  const [keyChoice, setKeyChoice] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; key?: string; totpCode?: string }>({});
  const [failure, setFailure] = useState<Extract<PayoutFailure, { kind: 'banner' }>>();
  const [step, setStep] = useState<'form' | 'reauth'>('form');
  const keyId = keyChoice || (keys.length === 1 ? keys[0]!.id : '');
  const pending = useRef<{ minor: number; total: number } | null>(null);
  const idem = useRef<{ sig: string; key: string } | null>(null);

  const typedMinor = amount.trim() ? parseMajorToMinor(amount) : null;
  const quote = useMemo(() => (terms && typedMinor !== null ? quotePixPayout({ net: typedMinor, terms }) : null), [terms, typedMinor]);
  const amountError = (): string | undefined => {
    if (!amount.trim()) return t('Enter an amount.');
    if (typedMinor === null) return t('Use numbers only, with at most 2 decimals (e.g. 150.00).');
    if (!terms || !quote) return undefined;
    if (!quote.ok)
      return quote.reason === 'below_minimum'
        ? t('The smallest amount a recipient can receive is {amount}.', { amount: money(quote.minimum, 'BRL') })
        : t('That amount is not valid.');
    if (quote.total > available)
      return t('With the fee, this is more than you can withdraw: {amount}.', { amount: money(available, 'BRL') });
    if (live && quote.total > terms.maxPerTransfer)
      return t('The most you can withdraw at once is {amount}.', { amount: money(terms.maxPerTransfer, 'BRL') });
    return undefined;
  };

  const send = (minor: number, total: number) => {
    pending.current = { minor, total };
    // one key per request: a retry (after the password step, a timeout) reuses it; a change of what is asked makes a new one
    const sig = JSON.stringify([mode, minor, live ? keyId : '']);
    if (idem.current?.sig !== sig) idem.current = { sig, key: newKey() };
    setFailure(undefined);
    create.mutate(
      {
        idempotencyKey: idem.current.key,
        body: {
          mode,
          currency: 'BRL',
          rail: 'pix',
          amount: minor,
          expectedTotal: total,
          ...(live ? { payoutAccountId: keyId, totpCode: code } : {}),
        },
      },
      {
        onSuccess: (p) => {
          toast({
            title: live ? t('Pix withdrawal requested') : t('Test Pix withdrawal created'),
            description: p.awaitingApproval
              ? t('{amount} to {destination}. It is large, so our team checks it before it is sent.', {
                  amount: money(p.netAmount ?? 0, 'BRL'),
                  destination: p.destination,
                })
              : t('{amount} to {destination}.', { amount: money(p.netAmount ?? 0, 'BRL'), destination: p.destination }),
            tone: 'good',
          });
          onClose();
        },
        onError: (err) => {
          const f = classifyPayoutError(err, mode);
          if (f.kind === 'reauth') setStep('reauth');
          else if (f.kind === 'field') {
            setErrors(f.field === 'totpCode' ? { totpCode: f.message } : { amount: f.message });
            if (f.field === 'totpCode') setCode('');
          } else {
            setFailure(f);
            if (f.refreshTerms) void termsQ.refetch();
          }
        },
      },
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    const next: typeof errors = {};
    next.amount = amountError();
    if (live && !keyId) next.key = t('Choose the Pix key that should receive the money.');
    if (live && !SIX.test(code)) next.totpCode = t('Enter the 6-digit code from your authenticator app.');
    setErrors(next);
    if (Object.values(next).some(Boolean) || !quote?.ok) return;
    send(quote.net, quote.total);
  };

  const onConfirmed = () => {
    setStep('form');
    if (pending.current) send(pending.current.minor, pending.current.total);
  };

  return (
    <>
      <Dialog
        open={step === 'form'}
        onClose={onClose}
        dismissable={false}
        title={t('Withdraw BRL by Pix')}
        description={
          live
            ? t('The money is sent to your Pix key. A fee is added on top of what you ask for.')
            : t('Simulated: nothing is sent. Test withdrawals go from Pending to In transit to Paid within a couple of minutes.')
        }
        footer={
          <>
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              type="submit"
              form="pix-payout-form"
              loading={create.isPending}
              loadingLabel={t('Requesting')}
              disabled={!!blockedBy || accountBlocked || !terms}
              aria-describedby={blockedBy ? 'pix-payout-blocked' : undefined}
            >
              {t('Request withdrawal')}
            </Button>
          </>
        }
      >
        <form id="pix-payout-form" className="stack" onSubmit={submit} noValidate>
          {accountBlocked && <AccountBlockedNotice />}
          <div aria-live="polite">
            {failure && (
              <Banner
                tone="bad"
                actions={
                  failure.action && (
                    <LinkButton size="sm" to={failure.action.to}>
                      {failure.action.label}
                    </LinkButton>
                  )
                }
              >
                {failure.message}
              </Banner>
            )}
          </div>
          {noKey && (
            <Banner
              tone="info"
              actions={
                <LinkButton size="sm" to="/settings?tab=payouts">
                  {t('Add a Pix key')}
                </LinkButton>
              }
            >
              {t('You have no approved Pix key yet. Add one in Settings; it is checked by our team before it can receive money.')}
            </Banner>
          )}
          {live && keys.length > 0 && (
            <Select
              label={t('Pix key')}
              name="pixKey"
              value={keyId}
              onChange={(e) => {
                setKeyChoice(e.target.value);
                setErrors((x) => ({ ...x, key: undefined }));
              }}
              placeholder={t('Choose a Pix key…')}
              options={keys.map((k) => ({ value: k.id, label: `${k.name} · ${k.label}` }))}
              error={errors.key}
              required
            />
          )}
          <Input
            label={t('Amount the recipient receives (BRL)')}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setErrors((x) => ({ ...x, amount: undefined }));
            }}
            error={errors.amount}
            required
            data-autofocus
            hint={
              <span className="row wrap">
                {rich('Available: <b>{amount}</b>', { b: bold }, { amount: money(available, 'BRL') })}
                {terms && rich('· Smallest: <b>{amount}</b>', { b: bold }, { amount: money(terms.min, 'BRL') })}
                {terms && available > terms.fee && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setAmount(minorToMajor(Math.max(0, available - terms.fee)));
                      setErrors((x) => ({ ...x, amount: undefined }));
                    }}
                  >
                    {t('Use the whole balance')}
                  </button>
                )}
              </span>
            }
          />
          {termsQ.isError && <Banner tone="warn">{t('We could not load the fee. Close this window and try again.')}</Banner>}
          {quote && quote.ok && (
            <dl className="withdraw-summary" aria-label={t('What will be sent')}>
              <div>
                <dt>{t('The recipient receives')}</dt>
                <dd>{money(quote.net, 'BRL')}</dd>
              </div>
              <div>
                <dt>{t('Fee')}</dt>
                <dd>+ {money(quote.fee, 'BRL')}</dd>
              </div>
              <div className="withdraw-total">
                <dt>{t('Leaves your balance')}</dt>
                <dd>{money(quote.total, 'BRL')}</dd>
              </div>
            </dl>
          )}
          {live && terms && quote?.ok && quote.total >= terms.approvalThreshold && (
            <Banner tone="info">{t('This amount is large: our team checks it before it is sent, so it may take a little longer.')}</Banner>
          )}
          {live && (
            <Input
              label={t('Authenticator code')}
              name="totpCode"
              className="control-code mono"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, ''));
                setErrors((x) => ({ ...x, totpCode: undefined }));
              }}
              error={errors.totpCode}
              hint={t('The 6-digit code your authenticator app shows right now.')}
              required
            />
          )}
          <p className="muted small withdraw-note">
            {live
              ? `${t('Live withdrawals are sent by our team and can be canceled while they are pending. A Pix payment cannot be undone once it is sent.')}${
                  terms
                    ? ` ${t('Limit: {perWithdrawal} per withdrawal, {perDay} every 24 hours.', {
                        perWithdrawal: money(terms.maxPerTransfer, 'BRL'),
                        perDay: money(terms.maxDaily, 'BRL'),
                      })}`
                    : ''
                }`
              : t('No real money moves in test mode.')}
          </p>
          {blockedBy && (
            <p id="pix-payout-blocked" className="payout-blocked" role="status">
              {blockedBy}
            </p>
          )}
        </form>
      </Dialog>
      <ReauthDialog
        open={step === 'reauth'}
        onClose={() => {
          setStep('form');
          pending.current = null;
        }}
        onConfirmed={onConfirmed}
      />
    </>
  );
}
