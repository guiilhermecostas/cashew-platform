import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FULL_ACCESS_CONFIRMATION, INVITE_TTL_HOURS, isFullAccess, type StaffInviteSentDto, type StaffPermission } from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { rich, t } from '../../i18n';
import { useSubmit } from '../../lib/hooks';
import { accessBody, emptyAccessForm, explainAccessError, validateAccessForm, type AccessErrors, type AccessForm } from './accessForm';
import { PermissionPicker, accessSummary } from './PermissionPicker';
import { INVITES_KEY, createInvite } from './teamApi';

/**
 * Invites someone to the staff console: the address and exactly what they may do. Selecting every permission is full access and needs the typed
 * word. The fresh authenticator code is sent with the request and is the confirmation; the link goes to the invitee by e-mail only: it is never
 * shown here. Everything is emptied when the dialog closes.
 */
export function InviteDialog({ open, onClose, allowed }: { open: boolean; onClose: () => void; allowed: readonly StaffPermission[] }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<AccessForm>(emptyAccessForm());
  const [errors, setErrors] = useState<AccessErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState<StaffInviteSentDto | null>(null);

  useEffect(() => {
    if (!open) {
      setForm(emptyAccessForm());
      setErrors({});
      setFailure(null);
      setSent(null);
    }
  }, [open]);

  const set = <K extends keyof AccessForm>(k: K, v: AccessForm[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((x) => ({ ...x, [k === 'permissions' ? 'permissions' : k]: undefined }));
  };
  const full = isFullAccess(form.permissions);

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const found = validateAccessForm(form, { needEmail: true });
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      const res = await createInvite({ email: form.email.trim().toLowerCase(), ...accessBody(form) });
      setForm((f) => ({ ...f, code: '', confirm: '' }));
      setSent(res);
      void qc.invalidateQueries({ queryKey: INVITES_KEY });
    } catch (e) {
      const x = explainAccessError(e);
      setErrors(x.errors);
      setFailure(x.message);
      if (x.clearCode) setForm((f) => ({ ...f, code: '' }));
    }
  });

  return (
    <Dialog
      open={open}
      wide
      onClose={pending ? () => undefined : onClose}
      title={t('Invite a team member')}
      description={sent ? undefined : t('They get an e-mail with a link to choose a password and set up an authenticator app.')}
      dismissable={false}
      footer={
        sent ? (
          <Button variant="primary" onClick={onClose}>
            {t('Done')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={pending}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" form="invite-form" loading={pending} loadingLabel={t('Sending the invitation…')}>
              {t('Send invitation')}
            </Button>
          </>
        )
      }
    >
      {sent ? (
        <div className="stack stack-3" role="status">
          {sent.emailSent ? (
            <Banner tone="good" title={t('Invitation sent')}>
              {rich(
                '<b>{email}</b> will receive the link by e-mail. It works once and expires in {hours} hours.',
                { b: (c) => <b>{c}</b> },
                { email: sent.email, hours: INVITE_TTL_HOURS },
              )}
            </Banner>
          ) : (
            <Banner tone="warn" title={t('The invitation exists, but the e-mail could not be sent')}>
              {rich('Check the mail settings, then use <b>Resend</b> on the Invitations tab.', { b: (c) => <b>{c}</b> })}
            </Banner>
          )}
          <p className="muted small">{t('Access: {summary}', { summary: accessSummary(sent.permissions) })}</p>
        </div>
      ) : (
        <form id="invite-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
          {failure && (
            <Banner tone="bad" title={t('The invitation was not sent')}>
              {failure}
            </Banner>
          )}
          <Input
            data-autofocus=""
            type="email"
            label={t('E-mail address')}
            hint={t('The person will use this address to sign in.')}
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            error={errors.email}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <PermissionPicker value={form.permissions} onChange={(p) => set('permissions', p)} allowed={allowed} error={errors.permissions} />
          <div className="invite-summary" aria-live="polite">
            {rich(
              '<b>{who}</b> will be able to: <span>{summary}</span>',
              { b: (c) => <b>{c}</b>, span: (c) => <span>{c}</span> },
              { who: form.email.trim() || t('This person'), summary: accessSummary(form.permissions) },
            )}
          </div>
          {full && (
            <Input
              label={t('Type {word} to confirm', { word: FULL_ACCESS_CONFIRMATION })}
              hint={t('Full access includes moving money, fees, provider keys and the team.')}
              value={form.confirm}
              onChange={(e) => set('confirm', e.target.value)}
              error={errors.confirm}
              autoComplete="off"
              spellCheck={false}
            />
          )}
          <Input
            label={t('Your authenticator code')}
            hint={t('A fresh 6-digit code from your own authenticator app confirms this invitation.')}
            value={form.code}
            onChange={(e) => set('code', e.target.value.replace(/\D/g, '').slice(0, 6))}
            error={errors.code}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
          />
        </form>
      )}
    </Dialog>
  );
}
