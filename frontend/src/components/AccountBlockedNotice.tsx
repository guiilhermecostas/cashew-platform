import { SUPPORT_EMAIL } from '@cashew/shared';
import { Banner } from './ui';
import { rich, t } from '../i18n';

/**
 * Shown on every page of the dashboard (and inside the dialogs that would be refused) while staff have blocked the account (ADR-0016).
 * It is NOT dismissible: the state does not go away until support lifts it. It says what stops working and where to write; the internal reason never
 * reaches the browser. The server is the authority: this only explains what it would refuse. The address comes from @cashew/shared, like the API's message.
 */
export function AccountBlockedNotice() {
  return (
    <Banner tone="bad" title={t('Your account is blocked')}>
      {rich(
        'You cannot create payments or request payouts, and the payments API is disabled for this account. If you have questions or need support, contact <mail>{email}</mail>.',
        { mail: (address) => <a href={`mailto:${SUPPORT_EMAIL}`}>{address}</a> },
        { email: SUPPORT_EMAIL },
      )}
    </Banner>
  );
}
