import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FULL_ACCESS_CONFIRMATION, isFullAccess, type AdminStaffMemberDto, type StaffPermission } from '@cashew/shared';
import { Banner, Button, Dialog, Input, useToast } from '../../components/ui';
import { rich, t } from '../../i18n';
import { ADMIN_KEY } from './api';
import { useSubmit } from '../../lib/hooks';
import { accessBody, emptyAccessForm, explainAccessError, validateAccessForm, type AccessErrors, type AccessForm } from './accessForm';
import { PermissionPicker, accessSummary } from './PermissionPicker';
import { updateAccess } from './teamApi';

/**
 * Changes what a member may do. It applies at once, even to a session that is already open. The same picker as the invitation, the same rules
 * (typed word for full access, a fresh authenticator code in the request); the server also refuses what the person changing it does not hold.
 */
export function EditAccessDialog({
  member,
  open,
  onClose,
  allowed,
}: {
  member: AdminStaffMemberDto | null;
  open: boolean;
  onClose: () => void;
  allowed: readonly StaffPermission[];
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState<AccessForm>(emptyAccessForm());
  const [errors, setErrors] = useState<AccessErrors>({});
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (open && member) {
      setForm(emptyAccessForm([...member.permissions]));
      setErrors({});
      setFailure(null);
    }
    if (!open) setForm(emptyAccessForm());
  }, [open, member]);

  const full = isFullAccess(form.permissions);
  const [submit, pending] = useSubmit(async () => {
    if (!member) return;
    setFailure(null);
    const found = validateAccessForm(form, { needEmail: false });
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      await updateAccess(member.id, accessBody(form));
      await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
      toast({ title: t('Access updated'), description: t('{name} has the new access right away.', { name: member.name }), tone: 'good' });
      onClose();
    } catch (e) {
      const x = explainAccessError(e);
      setErrors(x.errors);
      setFailure(x.message);
      if (x.clearCode) setForm((f) => ({ ...f, code: '' }));
    }
  });

  return (
    <Dialog
      open={open && !!member}
      wide
      onClose={pending ? () => undefined : onClose}
      title={member ? t('Edit access for {name}', { name: member.name }) : t('Edit access')}
      description={t('The change applies immediately, even if they are signed in right now.')}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="access-form" loading={pending} loadingLabel={t('Saving…')}>
            {t('Save access')}
          </Button>
        </>
      }
    >
      <form id="access-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        {failure && (
          <Banner tone="bad" title={t('The access was not changed')}>
            {failure}
          </Banner>
        )}
        <PermissionPicker
          value={form.permissions}
          onChange={(p) => {
            setForm((f) => ({ ...f, permissions: p }));
            setErrors((x) => ({ ...x, permissions: undefined, confirm: undefined }));
          }}
          allowed={allowed}
          error={errors.permissions}
        />
        <div className="invite-summary" aria-live="polite">
          {rich(
            '<b>{who}</b> will be able to: <span>{summary}</span>',
            { b: (c) => <b>{c}</b>, span: (c) => <span>{c}</span> },
            { who: member?.name ?? t('This member'), summary: accessSummary(form.permissions) },
          )}
        </div>
        {full && (
          <Input
            label={t('Type {word} to confirm', { word: FULL_ACCESS_CONFIRMATION })}
            value={form.confirm}
            onChange={(e) => setForm((f) => ({ ...f, confirm: e.target.value }))}
            error={errors.confirm}
            autoComplete="off"
            spellCheck={false}
          />
        )}
        <Input
          label={t('Your authenticator code')}
          hint={t('A fresh 6-digit code from your own authenticator app confirms this change.')}
          value={form.code}
          onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
          error={errors.code}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
        />
      </form>
    </Dialog>
  );
}
