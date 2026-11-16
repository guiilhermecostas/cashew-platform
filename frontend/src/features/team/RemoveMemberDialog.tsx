import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TeamMemberDto } from '@cashew/shared';
import { Banner, Button, Dialog, Input, useToast } from '../../components/ui';
import { useSubmit } from '../../lib/hooks';
import { explainAccessError } from './accessForm';
import { removeMember, teamKey } from './api';
import { t } from '../../i18n';

/**
 * Removes a member: they are signed out everywhere at once and can no longer sign in. A fresh authenticator code confirms it. What they could see is not
 * undone by removing them: API keys and webhook secrets stay valid until someone revokes or rolls them, and the dialog says so.
 */
export function RemoveMemberDialog({ member, open, onClose }: { member: TeamMemberDto | null; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCode('');
      setError(undefined);
      setFailure(null);
    }
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    if (!member) return;
    setFailure(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError(t('Enter the 6-digit code from your authenticator app'));
      return;
    }
    try {
      await removeMember(member.id, { totpCode: code.trim() });
      await qc.invalidateQueries({ queryKey: teamKey });
      toast({ title: t('Person removed'), description: t('{name} can no longer sign in.', { name: member.name }), tone: 'good' });
      onClose();
    } catch (e) {
      const x = explainAccessError(e);
      setError(x.errors.code);
      setFailure(x.errors.code ? null : x.message);
      if (x.clearCode) setCode('');
    }
  });

  const sawKeys = !!member?.permissions.some((p) => p === 'api_keys:manage' || p === 'webhooks:manage');

  return (
    <Dialog
      open={open && !!member}
      onClose={pending ? () => undefined : onClose}
      title={member ? t('Remove {name}?', { name: member.name }) : t('Remove this person?')}
      description={t('They lose access immediately and are signed out of every device.')}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="danger" type="submit" form="team-remove-form" loading={pending} loadingLabel={t('Removing…')}>
            {t('Remove person')}
          </Button>
        </>
      }
    >
      <form id="team-remove-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        {failure && (
          <Banner tone="bad" title={t('The person was not removed')}>
            {failure}
          </Banner>
        )}
        <Banner tone={sawKeys ? 'warn' : 'info'} title={t('Keys and secrets are not revoked')}>
          {sawKeys
            ? t(
                'This person could see API keys or webhook secrets. Removing them does not revoke those: review Developers > API keys and roll the webhook secrets you do not want them to keep.',
              )
            : t('Removing a person does not revoke API keys or webhook secrets. If they could see any, review Developers > API keys.')}
        </Banner>
        <Input
          data-autofocus=""
          label={t('Your authenticator code')}
          hint={t('A fresh 6-digit code from your own authenticator app confirms this.')}
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            setError(undefined);
          }}
          error={error}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
        />
      </form>
    </Dialog>
  );
}
