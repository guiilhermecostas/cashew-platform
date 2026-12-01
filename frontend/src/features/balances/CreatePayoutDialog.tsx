import { useMemo, useRef, useState, type FormEvent } from 'react';
import { formatRate, isConvertedForWithdrawal, quoteWithdrawal, withdrawalMinimum, type Currency, type Mode } from '@cashew/shared';
import { AccountBlockedNotice } from '../../components/AccountBlockedNotice';
import { Banner, Button, Dialog, Input, LinkButton, Select, useToast } from '../../components/ui';
import { rich, t } from '../../i18n';
import { formatDateTime, money } from '../../lib/format';
import { useAuthedSession } from '../../lib/session';
import { minorToMajor } from '../payments/money';
import { useCreatePayout, usePayoutReadiness, useWithdrawalTerms } from './api';
import { classifyPayoutError, type PayoutFailure } from './payoutErrors';
import { PayoutChecklist } from './PayoutChecklist';
import { rateText, usdt, withdrawalAmount } from './payoutFormat';
import { payoutDestination } from './serverTexts';
import { blockedReason } from './payoutRequirements';
import { validateWithdrawalAmount } from './payoutValidation';
import { ReauthDialog } from './ReauthDialog';

export interface CreatePayoutDialogProps {
  open: boolean;
  onClose: () => void;
  currency: Currency;
  /** Available balance in minor units; the withdrawal cannot exceed it. */
  available: number;
  mode: Mode;
}

const bold = (c: string) => <b>{c}</b>;

export function CreatePayoutDialog({ open, ...rest }: CreatePayoutDialogProps) {
  return open ? <WithdrawFlow {...rest} /> : null;
}

const SIX = /^\d{6}$/;
/** A new, unguessable key for ONE withdrawal request (`Idempotency-Key`: 16-64 characters of A-Z a-z 0-9 _ -). */
const newKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `k${Date.now()}${Math.random().toString(36).slice(2, 12)}`;

/**
 * Withdraw dialog. Withdrawals are paid in USDT: it shows the fee and exactly what will be received BEFORE the user confirms (the same `quoteWithdrawal` the
 * server uses), asks for a fresh authenticator code in live mode, and re-confirms the password automatically when the server asks (403 recent_auth_required),
 * then retries the same request under the same Idempotency-Key.
 */
function WithdrawFlow({ onClose, currency, available, mode }: Omit<CreatePayoutDialogProps, 'open'>) {
  const { toast } = useToast();
  const create = useCreatePayout();
  const live = mode === 'live';
  const readiness = usePayoutReadiness(mode);
  const termsQ = useWithdrawalTerms();
  const terms = termsQ.data;
  const checking = live && readiness.isLoading;
  const unmet = live && readiness.data ? blockedReason(readiness.data.requirements, readiness.data.payoutAccounts) : undefined;
  const { blocked: accountBlocked, faceCheckPending } = useAuthedSession().account; // ADR-0016, ADR-0036: the server refuses it too; this says so before the user types
  const wallets = (readiness.data?.payoutAccounts ?? []).filter((w) => w.status === 'approved');
  const paused = live && terms?.pausedUntil ? terms.pausedUntil : null;
  const blockedBy = accountBlocked
    ? undefined
    : faceCheckPending
      ? t('Withdrawals are paused until you finish the face verification we e-mailed you.')
      : checking
        ? t('Checking your withdrawal requirements…')
        : (unmet ?? (paused ? t('Withdrawals are paused until {date}.', { date: formatDateTime(paused) }) : undefined));

  const [amount, setAmount] = useState('');
  const [walletChoice, setWalletChoice] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; wallet?: string; totpCode?: string }>({});
  const [failure, setFailure] = useState<Extract<PayoutFailure, { kind: 'banner' }>>();
  const [step, setStep] = useState<'form' | 'reauth'>('form');
  const walletId = walletChoice || (wallets.length === 1 ? wallets[0]!.id : '');
  const pending = useRef<{ minor: number; expected: number | undefined } | null>(null);
  const idem = useRef<{ sig: string; key: string } | null>(null);
  const fmt = (m: number) => money(m, currency);

  const minimum = terms ? withdrawalMinimum(terms, currency) : 0;
  const converted = isConvertedForWithdrawal(currency);
  const typed = validateWithdrawalAmount(amount, available, currency, minimum);
  const quote = useMemo(
    () => (terms && typed.ok ? quoteWithdrawal({ amount: typed.minor, currency, terms }) : null),
    [terms, typed.ok, typed.ok ? typed.minor : 0, currency], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const send = (minor: number, expected: number | undefined) => {
    pending.current = { minor, expected };
    // one key per request: a retry (after the password step, a timeout) reuses it; a change of what is asked makes a new one
    const sig = JSON.stringify([mode, currency, minor, live ? walletId : '']);
    if (idem.current?.sig !== sig) idem.current = { sig, key: newKey() };
    setFailure(undefined);
    create.mutate(
      {
        idempotencyKey: idem.current.key,
        body: {
          mode,
          currency,
          amount: minor,
          ...(live ? { payoutAccountId: walletId, totpCode: code } : {}),
          ...(expected !== undefined ? { expectedUsdtAmount: expected } : {}),
        },
      },
      {
        onSuccess: (p) => {
          toast({
            title: live ? t('Withdrawal requested') : t('Test withdrawal created'),
            description: t('{usdt} to {destination}.', { usdt: usdt(p.usdtAmount), destination: payoutDestination(p.destination) }),
            tone: 'good',
          });
          onClose();
        },
        onError: (err) => {
          const f = classifyPayoutError(err, mode);
          if (f.kind === 'reauth') setStep('reauth');
          else if (f.kind === 'field') {
            setErrors(f.field === 'totpCode' ? { totpCode: f.message } : { amount: f.message });
            if (f.field === 'totpCode') setCode(''); // an authenticator code is single use
          } else {
            setFailure(f);
            if (f.requirement) void readiness.refetch(); // the server knows better: bring the checklist in line with it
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
    if (!typed.ok) next.amount = typed.message;
    if (live && !walletId) next.wallet = t('Choose the wallet that should receive the USDT.');
    if (live && !SIX.test(code)) next.totpCode = t('Enter the 6-digit code from your authenticator app.');
    if (typed.ok && quote && !quote.ok)
      next.amount = quote.reason === 'fee_exceeds_amount' ? t('The amount must be larger than the withdrawal fee.') : undefined;
    setErrors(next);
    if (Object.values(next).some(Boolean) || !typed.ok) return;
    send(typed.minor, quote?.ok ? quote.usdtAmount : undefined);
  };

  const onConfirmed = () => {
    setStep('form');
    if (pending.current) send(pending.current.minor, pending.current.expected);
  };

  return (
    <>
      <Dialog
        open={step === 'form'}
        onClose={onClose}
        dismissable={false}
        title={t('Withdraw {currency} in USDT', { currency })}
        description={
          live
            ? t('The USDT is sent to your wallet. A fee is deducted from the amount.')
            : t('Simulated: nothing is sent. Test withdrawals go from Pending to In transit to Paid within a couple of minutes.')
        }
        footer={
          <>
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              type="submit"
              form="payout-form"
              loading={create.isPending}
              loadingLabel={t('Requesting')}
              disabled={!!blockedBy || accountBlocked || !terms}
              aria-describedby={blockedBy ? 'payout-blocked' : undefined}
            >
              {t('Request withdrawal')}
            </Button>
          </>
        }
      >
        <form id="payout-form" className="stack" onSubmit={submit} noValidate>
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
          {live && (
            <PayoutChecklist
              readiness={readiness.data}
              loading={checking}
              failed={readiness.isError}
              onRetry={() => void readiness.refetch()}
            />
          )}
          {live && wallets.length > 0 && (
            <Select
              label={t('Wallet')}
              name="wallet"
              value={walletId}
              onChange={(e) => {
                setWalletChoice(e.target.value);
                setErrors((x) => ({ ...x, wallet: undefined }));
              }}
              placeholder={t('Choose a wallet…')}
              options={wallets.map((w) => ({ value: w.id, label: `${w.name} · ${w.label}` }))}
              error={errors.wallet}
              required
            />
          )}
          <Input
            label={t('Amount ({currency})', { currency })}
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
                {rich('Available: <b>{amount}</b>', { b: bold }, { amount: fmt(available) })}
                {terms && rich('· Minimum: <b>{amount}</b>', { b: bold }, { amount: withdrawalAmount(minimum, currency) })}
                {terms && available >= minimum && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setAmount(minorToMajor(available));
                      setErrors((x) => ({ ...x, amount: undefined }));
                    }}
                  >
                    {t('Use full amount')}
                  </button>
                )}
              </span>
            }
          />
          {termsQ.isError && <Banner tone="warn">{t('We could not load the fee. Close this window and try again.')}</Banner>}
          {quote && quote.ok && (
            <dl className="withdraw-summary" aria-label={t('What you will receive')}>
              <div>
                <dt>{t('Amount')}</dt>
                <dd>{fmt(quote.amount)}</dd>
              </div>
              {converted && (
                <div>
                  <dt>{t('Exchange rate')}</dt>
                  <dd>{t('1 {currency} = {rate} USD', { currency, rate: rateText(formatRate(quote.ratePpm)) })}</dd>
                </div>
              )}
              {converted && (
                <div>
                  <dt>{t('Value in US dollars')}</dt>
                  <dd>{withdrawalAmount(quote.grossUsd, 'USD')}</dd>
                </div>
              )}
              <div>
                <dt>{t('Fee')}</dt>
                <dd>− {withdrawalAmount(quote.feeUsd, 'USD')}</dd>
              </div>
              <div className="withdraw-total">
                <dt>{t('You receive')}</dt>
                <dd>{usdt(quote.usdtAmount)}</dd>
              </div>
            </dl>
          )}
          {quote && !quote.ok && quote.reason === 'rate_unavailable' && (
            <Banner tone="warn">
              {t('{currency} balances cannot be withdrawn yet: the exchange rate has not been set. Please contact support.', { currency })}
            </Banner>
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
              ? `${t('Live withdrawals are sent by our team and can be canceled while they are pending. Send and receive USDT on the same network: a wrong network cannot be recovered.')}${
                  terms
                    ? ` ${t('Limit: {perWithdrawal} per withdrawal, {perDay} every 24 hours.', {
                        perWithdrawal: withdrawalAmount(terms.maxWithdrawalUsd, 'USD'),
                        perDay: withdrawalAmount(terms.maxDailyUsd, 'USD'),
                      })}`
                    : ''
                }`
              : t('No real money moves in test mode.')}
          </p>
          {blockedBy && (
            <p id="payout-blocked" className="payout-blocked" role="status">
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
