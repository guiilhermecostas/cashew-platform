import { useRef, useState, type FormEvent } from 'react';
import type { Currency, Mode } from '@cashew/shared';
import { Banner, Button, Dialog, Input, LinkButton, useToast } from '../../components/ui';
import { money } from '../../lib/format';
import { minorToMajor } from '../payments/money';
import { useCreatePayout, usePayoutReadiness } from './api';
import { classifyPayoutError, type PayoutFailure } from './payoutErrors';
import { PayoutChecklist } from './PayoutChecklist';
import { blockedReason } from './payoutRequirements';
import { validatePayoutAmount } from './payoutValidation';
import { ReauthDialog } from './ReauthDialog';

export interface CreatePayoutDialogProps {
  open: boolean;
  onClose: () => void;
  currency: Currency;
  /** Available balance in minor units; the payout cannot exceed it. */
  available: number;
  mode: Mode;
}

export function CreatePayoutDialog({ open, ...rest }: CreatePayoutDialogProps) {
  return open ? <PayoutFlow {...rest} /> : null;
}

/** Form dialog + automatic password re-confirmation (403 recent_auth_required) followed by a retry of the same payout. */
function PayoutFlow({ onClose, currency, available, mode }: Omit<CreatePayoutDialogProps, 'open'>) {
  const { toast } = useToast();
  const create = useCreatePayout();
  // Live payouts: ask first what is still missing, so the user is never taught by failing. Test payouts have no requirements, so nothing to ask.
  const live = mode === 'live';
  const readiness = usePayoutReadiness(mode, currency);
  const checking = live && readiness.isLoading;
  const unmet = live && readiness.data ? blockedReason(readiness.data.requirements, readiness.data.bankAccount, currency) : undefined;
  const blockedBy = checking ? 'Checking your payout requirements…' : unmet;
  const [amount, setAmount] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [failure, setFailure] = useState<Extract<PayoutFailure, { kind: 'banner' }>>();
  const [step, setStep] = useState<'form' | 'reauth'>('form');
  const pendingMinor = useRef<number | null>(null);
  const fmt = (m: number) => money(m, currency);

  const send = (minor: number) => {
    pendingMinor.current = minor;
    setFailure(undefined);
    create.mutate(
      { mode, currency, amount: minor },
      {
        onSuccess: (p) => {
          toast({ title: 'Payout created', description: `${fmt(p.amount)} is on its way to ${p.destination}.`, tone: 'good' });
          onClose();
        },
        onError: (err) => {
          const f = classifyPayoutError(err, mode);
          if (f.kind === 'reauth') setStep('reauth');
          else if (f.kind === 'field') setFieldError(f.message);
          else {
            setFailure(f);
            if (f.requirement) void readiness.refetch(); // the server knows better: bring the checklist in line with it
          }
        },
      },
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    const v = validatePayoutAmount(amount, available, fmt);
    if (!v.ok) {
      setFieldError(v.message);
      return;
    }
    setFieldError(undefined);
    send(v.minor);
  };

  const onConfirmed = () => {
    setStep('form');
    if (pendingMinor.current !== null) send(pendingMinor.current);
  };

  return (
    <>
      <Dialog
        open={step === 'form'}
        onClose={onClose}
        dismissable={false}
        title={`Create ${currency} payout`}
        description={
          live
            ? `Move money from your available ${currency} balance to your bank account.`
            : `Move money from your available ${currency} test balance to the simulated test bank.`
        }
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              form="payout-form"
              loading={create.isPending}
              loadingLabel="Creating payout"
              disabled={!!blockedBy}
              aria-describedby={blockedBy ? 'payout-blocked' : undefined}
            >
              Create payout
            </Button>
          </>
        }
      >
        <form id="payout-form" className="stack" onSubmit={submit} noValidate>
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
              currency={currency}
              loading={checking}
              failed={readiness.isError}
              onRetry={() => void readiness.refetch()}
            />
          )}
          <Input
            label={`Amount (${currency})`}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setFieldError(undefined);
            }}
            error={fieldError}
            required
            data-autofocus
            hint={
              <span className="row wrap">
                Available: <b>{fmt(available)}</b>
                {available >= 100 && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setAmount(minorToMajor(available));
                      setFieldError(undefined);
                    }}
                  >
                    Use full amount
                  </button>
                )}
              </span>
            }
          />
          <p className="muted small">
            {live
              ? `Live payouts ${unmet || !readiness.data?.bankAccount ? '' : `go to your ${currency} payout account (${readiness.data.bankAccount.label}) and `}arrive about 2 days after you create them.`
              : 'Test payouts go to a simulated test bank and no real money moves. They go from Pending to In transit to Paid within a couple of minutes.'}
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
          pendingMinor.current = null;
        }}
        onConfirmed={onConfirmed}
      />
    </>
  );
}
