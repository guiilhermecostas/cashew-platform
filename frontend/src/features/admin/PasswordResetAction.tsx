import { useState } from 'react';
import type { AdminOwnerDto } from '@cashew/shared';
import { Button } from '../../components/ui';
import { t } from '../../i18n';
import { sendPasswordReset } from './api';
import { StaffActionDialog } from './components';

/**
 * "Send password reset" for one person of a merchant account (ADR-0035). One click opens the confirmation (and, when the step-up window is closed, asks
 * for a fresh authenticator code); on confirm the server e-mails the person a single-use link, to the address ON FILE. The console never shows the link and
 * never sets a password. Shown only to members who hold `merchants:reset_password`: the server refuses anyone else.
 */
export function PasswordResetAction({ accountId, user }: { accountId: string; user: Pick<AdminOwnerDto, 'userId' | 'name' | 'email'> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} aria-label={t('Send password reset to {name}', { name: user.name })}>
        {t('Send password reset')}
      </Button>
      <StaffActionDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('Send a password reset?')}
        description={t(
          'A link to choose a new password will be e-mailed to {email}. It works once and expires in 30 minutes. You will not see the link, and {name} keeps the current password until they use it.',
          { email: user.email, name: user.name },
        )}
        confirmLabel={t('Send e-mail')}
        successTitle={t('Reset e-mail sent to {email}', { email: user.email })}
        run={async () => {
          await sendPasswordReset(accountId, user.userId);
        }}
      />
    </>
  );
}
