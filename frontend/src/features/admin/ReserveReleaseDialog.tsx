import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RESERVE_LIMITS, parseMajorToMinor, type AdminReserveDto, type Currency } from '@cashew/shared';
import { Banner, Button, Dialog, Input, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { money } from '../../lib/format';
import { useSubmit } from '../../lib/hooks';
import { ADMIN_KEY, releaseReserves } from './api';
import { explainReserveError, validateReleaseForm, type ReserveFormErrors } from './reserveForm';

/** What is released: one reserve (all of it, or part), or everything held for one merchant. */
export type ReleaseTarget =
  | { kind: 'reserve'; reserve: Pick<AdminReserveDto, 'id' | 'currency' | 'held' | 'paymentId'> }
  | { kind: 'merchant'; accountId: string; name: string; held: Array<{ currency: Currency; held: number; reserves: number }> };

/**
 * Gives held money back to a merchant now. The fresh authenticator code is sent in the body and is the confirmation: the server checks it and
 * spends it with the release, so a step-up window is not enough here. The code is never reused: it is emptied after any refusal about it.
 * Everything is emptied when the dialog closes.
 */
export function ReserveReleaseDialog({ target, onClose }: { target: ReleaseTarget | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<ReserveFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const open = target !== null;

  useEffect(() => {
    if (!open) {
      setAmount('');
      setNote('');
      setCode('');
      setErrors({});
      setFailure(null);
    }
  }, [open]);

  const partial = target?.kind === 'reserve';
  const heldNow = target?.kind === 'reserve' ? target.reserve.held : 0;
  const typed = partial && amount.trim() ? parseMajorToMinor(amount) : null;
  // What will go back, per currency, in the server's own units: a valid partial amount, or everything that is held.
  const preview: Array<{ currency: Currency; amount: number }> =
    target === null
      ? []
      : target.kind === 'reserve'
        ? [{ currency: target.reserve.currency, amount: typed !== null && typed >= 1 && typed <= heldNow ? typed : heldNow }]
        : target.held.map((h) => ({ currency: h.currency, amount: h.held }));

  const [submit, pending] = useSubmit(async () => {
    if (!target) return;
    setFailure(null);
    const found = validateReleaseForm({ amount, note, code }, { partial: !!partial, held: heldNow });
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      const minor = partial && amount.trim() ? parseMajorToMinor(amount) : null;
      const res = await releaseReserves({
        ...(target.kind === 'reserve' ? { reserveId: target.reserve.id } : { accountId: target.accountId }),
        ...(minor !== null ? { amount: minor } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        totpCode: code.trim(),
      });
      setCode('');
      toast({
        title: res.released.length
          ? t('Released {amounts}', { amounts: res.released.map((r) => money(r.amount, r.currency)).join(' + ') })
          : t('Nothing to release'),
        tone: 'good',
      });
      await qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
      onClose();
    } catch (e) {
      const x = explainReserveError(e);
      setErrors(x.errors);
      setFailure(x.message);
      if (x.clearCode) setCode('');
    }
  });

  const title = target?.kind === 'merchant' ? t('Release everything held for this merchant') : t('Release held funds');
  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={title}
      description={
        target?.kind === 'merchant'
          ? t('The money held from every sale of {name} goes back to its available balance now, instead of on schedule.', {
              name: target.name,
            })
          : t('The money held from this sale goes back to the merchant’s available balance now, instead of on schedule.')
      }
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="reserve-release-form" loading={pending} loadingLabel={t('Releasing…')}>
            {t('Release funds')}
          </Button>
        </>
      }
    >
      <form id="reserve-release-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        {failure && (
          <Banner tone="bad" title={t('The funds were not released')}>
            {failure}
          </Banner>
        )}
        {preview.length > 0 && (
          <Banner tone="info" title={t('You are releasing')}>
            <span data-testid="release-preview">{preview.map((p) => `${money(p.amount, p.currency)} ${p.currency}`).join(' + ')}</span>
            {target?.kind === 'merchant' && <> {t('from {n} reserve(s)', { n: target.held.reduce((n, h) => n + h.reserves, 0) })}</>}
          </Banner>
        )}
        {partial && (
          <Input
            data-autofocus=""
            label={t('Amount (optional)')}
            hint={t('Leave it empty to release everything held ({amount}).', { amount: money(heldNow, target.reserve.currency) })}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setErrors((x) => ({ ...x, amount: undefined }));
            }}
            error={errors.amount}
            inputMode="decimal"
            autoComplete="off"
          />
        )}
        <Textarea
          label={t('Note (optional)')}
          hint={t('Only staff can read this. The merchant never sees it.')}
          rows={2}
          maxLength={RESERVE_LIMITS.noteMaxChars}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setErrors((x) => ({ ...x, note: undefined }));
          }}
          error={errors.note}
        />
        <Input
          {...(partial ? {} : { 'data-autofocus': '' })}
          label={t('Your authenticator code')}
          hint={t('A fresh 6-digit code from your own authenticator app confirms this release. A code cannot be used twice.')}
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            setErrors((x) => ({ ...x, code: undefined }));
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
