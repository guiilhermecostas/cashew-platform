import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ACQUIRER_LIVE_CONFIRMATION, type AcquirerModeStatusDto, type AcquirerProvider } from '@cashew/shared';
import { Banner, Button, Dialog, Input, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { ACQUIRER_KEY, removeAcquirerKeys } from './api';

/**
 * Removes the keys saved in the console for one provider and mode. The legacy environment keys (if any) take over; otherwise test goes back to the
 * built-in sandbox and live stops taking payments. A fresh authenticator code confirms it, like every change of these keys.
 */
export function AcquirerRemoveDialog({
  provider,
  label,
  status,
  open,
  onClose,
}: {
  provider: AcquirerProvider;
  label: string;
  status: AcquirerModeStatusDto;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const live = status.mode === 'live';
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ code?: string; confirm?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCode('');
      setConfirm('');
      setErrors({});
      setFailure(null);
    }
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const next: typeof errors = {};
    if (!/^\d{6}$/.test(code)) next.code = 'Enter the 6-digit code from your authenticator app';
    if (live && confirm.trim() !== ACQUIRER_LIVE_CONFIRMATION) next.confirm = `Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm`;
    setErrors(next);
    if (next.code || next.confirm) return;
    try {
      await removeAcquirerKeys(provider, status.mode, { totpCode: code, ...(live ? { confirm: confirm.trim() } : {}) });
      void qc.invalidateQueries({ queryKey: ACQUIRER_KEY });
      toast({ title: `${label} ${status.mode} keys removed`, tone: 'good' });
      onClose();
    } catch (e) {
      setCode('');
      if (isApiError(e) && e.code === 'mfa_invalid') setErrors({ code: 'That code is not valid. Wait for the next one and try again.' });
      else setFailure(isApiError(e) ? e.message : 'Something went wrong. Please try again.');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={`Remove the ${label} ${status.mode} keys?`}
      description={
        live
          ? 'Live payments stop being accepted until live keys are added again (unless the server still has legacy keys). Payments already made are not changed.'
          : 'Test payments go back to the built-in sandbox (unless the server still has legacy keys).'
      }
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="danger" type="submit" form="acquirer-remove-form" loading={pending} loadingLabel="Removing…">
            Remove keys
          </Button>
        </>
      }
    >
      <form id="acquirer-remove-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        {failure && (
          <Banner tone="bad" title="The keys were not removed">
            {failure}
          </Banner>
        )}
        {live && (
          <Input
            data-autofocus=""
            label={`Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm`}
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              setErrors((x) => ({ ...x, confirm: undefined }));
            }}
            error={errors.confirm}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            required
          />
        )}
        <Input
          {...(live ? {} : { 'data-autofocus': '' })}
          label="Authenticator code"
          hint="A fresh code confirms this change. A code cannot be used twice."
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          className="control-code"
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            setErrors((x) => ({ ...x, code: undefined }));
          }}
          error={errors.code}
          required
        />
      </form>
    </Dialog>
  );
}
