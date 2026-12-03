import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminStaffMemberDto } from '@cashew/shared';
import { Banner, Button, Dialog, Input, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { rich, t } from '../../i18n';
import { ADMIN_KEY } from './api';
import { startSignInReset } from './teamApi';

/**
 * Starts the reset of a member's sign-in (lost password or lost authenticator). The member gets a link by e-mail and sets both again; nothing secret is shown
 * here. Their current password and authenticator stop working at once, and they are signed out everywhere. A fresh authenticator code of the person asking
 * confirms it (it travels in the request).
 */
export function ResetSignInDialog({ member, open, onClose }: { member: AdminStaffMemberDto | null; open: boolean; onClose: () => void }) {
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
    const value = code.trim();
    if (!/^\d{6}$/.test(value)) {
      setError(t('Enter the 6-digit code from your authenticator app'));
      return;
    }
    setError(undefined);
    try {
      const r = await startSignInReset(member.id, value);
      await qc.invalidateQueries({ queryKey: [ADMIN_KEY, 'staff'] });
      if (r.emailSent)
        toast({
          title: t('Sign-in reset started'),
          description: t('{name} was e-mailed a link to set up a new password and authenticator.', { name: member.name }),
          tone: 'good',
        });
      else
        toast({
          title: t('Reset started, e-mail not sent'),
          description: t('The e-mail to {name} could not be sent. Use “Send link again” on their row.', { name: member.name }),
          tone: 'bad',
        });
      onClose();
    } catch (e) {
      setCode('');
      if (!isApiError(e)) {
        setFailure(t('Something went wrong. Please try again.'));
        return;
      }
      if (e.code === 'mfa_invalid' || e.code === 'account_locked' || e.fields?.totpCode) setError(e.fields?.totpCode ?? e.message);
      else setFailure(e.message);
    }
  });

  return (
    <Dialog
      open={open && !!member}
      onClose={pending ? () => undefined : onClose}
      title={member ? t('Reset sign-in for {name}?', { name: member.name }) : t('Reset sign-in')}
      description={t('Use this when someone lost their password or their authenticator app.')}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="danger" type="submit" form="reset-signin-form" loading={pending} loadingLabel={t('Resetting…')}>
            {t('Reset sign-in')}
          </Button>
        </>
      }
    >
      <form id="reset-signin-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        {failure && (
          <Banner tone="bad" title={t('The sign-in was not reset')}>
            {failure}
          </Banner>
        )}
        <ul className="stack stack-1 small">
          <li>
            {rich(
              '<b>{name}</b> is signed out everywhere, and their current password and authenticator stop working right away.',
              { b: (c) => <b>{c}</b> },
              { name: member?.name ?? t('This member') },
            )}
          </li>
          <li>
            {t(
              'They get an e-mail at {email} with a link, valid for 24 hours, to choose a new password and set up the authenticator again.',
              { email: member?.email ?? '' },
            )}
          </li>
          <li>{t('You never see their password or authenticator key. You can cancel the reset until they finish it.')}</li>
        </ul>
        <Input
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
