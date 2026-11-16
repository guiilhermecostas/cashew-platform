import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  FULL_ACCESS_CONFIRMATION,
  TEAM_INVITE_TTL_HOURS,
  isFullTeamAccess,
  type TeamInviteSentDto,
  type TeamPermission,
} from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { useSubmit } from '../../lib/hooks';
import { accessBody, emptyAccessForm, explainAccessError, validateAccessForm, type AccessErrors, type AccessForm } from './accessForm';
import { createInvite, teamKey } from './api';
import { PermissionPicker, accessSummary } from './PermissionPicker';

/**
 * Invites someone to the account: the address and exactly what they may do. Selecting every permission is full access and needs the typed word. The
 * fresh authenticator code is sent with the request and is the confirmation; the link goes to the invitee by e-mail only: it is never shown here.
 * Everything is emptied when the dialog closes.
 */
export function InviteDialog({ open, onClose, allowed }: { open: boolean; onClose: () => void; allowed: readonly TeamPermission[] }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<AccessForm>(emptyAccessForm());
  const [errors, setErrors] = useState<AccessErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState<TeamInviteSentDto | null>(null);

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
    setErrors((x) => ({ ...x, [k]: undefined }));
  };
  const full = isFullTeamAccess(form.permissions);

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const found = validateAccessForm(form, { needEmail: true });
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      const res = await createInvite({ email: form.email.trim().toLowerCase(), ...accessBody(form) });
      setForm((f) => ({ ...f, code: '', confirm: '' }));
      setSent(res);
      void qc.invalidateQueries({ queryKey: teamKey });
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
      title="Invite a person"
      description={sent ? undefined : 'They get an e-mail with a link to choose a password and set up an authenticator app.'}
      dismissable={false}
      footer={
        sent ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="team-invite-form" loading={pending} loadingLabel="Sending the invitation…">
              Send invitation
            </Button>
          </>
        )
      }
    >
      {sent ? (
        <div className="stack stack-3" role="status">
          {sent.emailSent ? (
            <Banner tone="good" title="Invitation sent">
              <b>{sent.email}</b> will receive the link by e-mail. It works once and expires in {TEAM_INVITE_TTL_HOURS} hours.
            </Banner>
          ) : (
            <Banner tone="warn" title="The invitation was created, but the e-mail could not be sent">
              Use <b>Resend</b> next to the invitation in the list to try again.
            </Banner>
          )}
          <p className="muted small">Access: {accessSummary(sent.permissions)}</p>
        </div>
      ) : (
        <form id="team-invite-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
          {failure && (
            <Banner tone="bad" title="The invitation was not sent">
              {failure}
            </Banner>
          )}
          <Input
            data-autofocus=""
            type="email"
            label="E-mail address"
            hint="The person will use this address to sign in."
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            error={errors.email}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <PermissionPicker value={form.permissions} onChange={(p) => set('permissions', p)} allowed={allowed} error={errors.permissions} />
          <div className="tm-summary" aria-live="polite">
            <b>{form.email.trim() || 'This person'}</b> will be able to: <span>{accessSummary(form.permissions)}</span>
          </div>
          {full && (
            <Input
              label={`Type ${FULL_ACCESS_CONFIRMATION} to confirm`}
              hint="Full access includes withdrawing money, wallets, API keys and the team."
              value={form.confirm}
              onChange={(e) => set('confirm', e.target.value)}
              error={errors.confirm}
              autoComplete="off"
              spellCheck={false}
            />
          )}
          <Input
            label="Your authenticator code"
            hint="A fresh 6-digit code from your own authenticator app confirms this invitation."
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
