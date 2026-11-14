import { useState, type FormEvent } from 'react';
import type { PayoutDto } from '@cashew/shared';
import { Banner, Button, Dialog, Input, useToast } from '../../components/ui';
import { money } from '../../lib/format';
import { useCancelPayout } from './api';
import { classifyPayoutError } from './payoutErrors';
import { usdt } from './payoutFormat';
import { ReauthDialog } from './ReauthDialog';

const SIX = /^\d{6}$/;

/**
 * Cancels a PENDING withdrawal: the whole amount (fee included) goes back to the balance. A live one needs a fresh authenticator code and, when the server
 * asks, the password again (the same two proofs as requesting it); a test one is only confirmed.
 */
export function CancelWithdrawalDialog({ payout, onClose }: { payout: PayoutDto | null; onClose: () => void }) {
  return payout ? <CancelFlow payout={payout} onClose={onClose} /> : null;
}

function CancelFlow({ payout, onClose }: { payout: PayoutDto; onClose: () => void }) {
  const { toast } = useToast();
  const cancel = useCancelPayout();
  const live = payout.mode === 'live';
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [banner, setBanner] = useState<string>();
  const [step, setStep] = useState<'form' | 'reauth'>('form');

  const run = () => {
    setBanner(undefined);
    cancel.mutate(
      { id: payout.id, ...(live ? { totpCode: code } : {}) },
      {
        onSuccess: () => {
          toast({
            title: 'Withdrawal canceled',
            description: `${money(payout.amount, payout.currency)} is back in your balance.`,
            tone: 'good',
          });
          onClose();
        },
        onError: (err) => {
          const f = classifyPayoutError(err, payout.mode);
          if (f.kind === 'reauth') setStep('reauth');
          else if (f.kind === 'field') {
            setError(f.message);
            setCode('');
          } else setBanner(f.message);
        },
      },
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (cancel.isPending) return;
    if (live && !SIX.test(code)) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setError(undefined);
    run();
  };

  return (
    <>
      <Dialog
        open={step === 'form'}
        onClose={onClose}
        dismissable={false}
        title="Cancel this withdrawal?"
        description={`${money(payout.amount, payout.currency)} · ${usdt(payout.usdtAmount)} to ${payout.destination}`}
        footer={
          <>
            <Button onClick={onClose}>Keep it</Button>
            <Button variant="danger" type="submit" form="cancel-withdrawal-form" loading={cancel.isPending} loadingLabel="Canceling">
              Cancel withdrawal
            </Button>
          </>
        }
      >
        <form id="cancel-withdrawal-form" className="stack" onSubmit={submit} noValidate autoComplete="off">
          {banner && <Banner tone="bad">{banner}</Banner>}
          <p className="muted" style={{ margin: 0 }}>
            The whole amount, fee included, goes back to your available balance. You can only cancel while the withdrawal is pending: once
            our team starts it, it cannot be stopped.
          </p>
          {live && (
            <Input
              data-autofocus=""
              label="Authenticator code"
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
                setError(undefined);
              }}
              error={error}
              hint="The 6-digit code your authenticator app shows right now."
              required
            />
          )}
        </form>
      </Dialog>
      <ReauthDialog
        open={step === 'reauth'}
        onClose={() => setStep('form')}
        onConfirmed={() => {
          setStep('form');
          run();
        }}
      />
    </>
  );
}
