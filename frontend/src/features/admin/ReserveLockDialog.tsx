import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RESERVE_LIMITS, RESERVE_LOCK_CONFIRMATION } from '@cashew/shared';
import { Banner, Button, Dialog, Input, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useSubmit } from '../../lib/hooks';
import { ADMIN_KEY, lockReserve } from './api';
import { explainReserveError, validateLockForm, type ReserveFormErrors } from './reserveForm';

/**
 * Locks a merchant's reserve for good: fraud was found. What is held stays held and nothing is released any more, by anyone. It cannot be undone,
 * so it asks for the reason, the typed word and a fresh authenticator code (sent in the body, checked and spent by the server).
 */
export function ReserveLockDialog({
  accountId,
  merchantName,
  open,
  onClose,
}: {
  accountId: string;
  merchantName: string;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<ReserveFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setReason('');
      setConfirm('');
      setCode('');
      setErrors({});
      setFailure(null);
    }
  }, [open]);

  const clear = (k: keyof ReserveFormErrors) => setErrors((x) => ({ ...x, [k]: undefined }));
  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const found = validateLockForm({ reason, confirm, code });
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      await lockReserve(accountId, { reason: reason.trim(), confirm: confirm.trim(), totpCode: code.trim() });
      setCode('');
      toast({ title: t('Reserve locked permanently'), tone: 'good' });
      await qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
      onClose();
    } catch (e) {
      const x = explainReserveError(e);
      setErrors(x.errors);
      setFailure(x.message);
      if (x.clearCode) setCode('');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={t('Lock this reserve permanently')}
      description={t('Use this when fraud was found on the account of {name}.', { name: merchantName })}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="danger" type="submit" form="reserve-lock-form" loading={pending} loadingLabel={t('Locking…')}>
            {t('Lock the reserve permanently')}
          </Button>
        </>
      }
    >
      <form id="reserve-lock-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        <Banner tone="warn" title={t('This cannot be undone')}>
          {t(
            'Everything held for this merchant stays held and nothing more is released, by anyone. Fraudulent sales still have to be refunded to the customers from the payments page.',
          )}
        </Banner>
        {failure && (
          <Banner tone="bad" title={t('The reserve was not locked')}>
            {failure}
          </Banner>
        )}
        <Textarea
          data-autofocus=""
          label={t('Why is it being locked?')}
          hint={t('An internal note for staff. The merchant never sees it. At least 10 characters.')}
          rows={3}
          maxLength={RESERVE_LIMITS.noteMaxChars}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            clear('reason');
          }}
          error={errors.reason}
          required
        />
        <Input
          label={t('Type {word} to confirm', { word: RESERVE_LOCK_CONFIRMATION })}
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value);
            clear('confirm');
          }}
          error={errors.confirm}
          autoComplete="off"
          spellCheck={false}
          required
        />
        <Input
          label={t('Your authenticator code')}
          hint={t('A fresh 6-digit code from your own authenticator app confirms this. A code cannot be used twice.')}
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            clear('code');
          }}
          error={errors.code}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="control-code"
          required
        />
      </form>
    </Dialog>
  );
}
