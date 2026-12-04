import { PageHeader } from '../../components/ui';
import { t } from '../../i18n';
import { SalesNotificationCard } from '../push/SalesNotificationCard';
import { adminPushApi } from '../push/pushClient';
import { useAdminTitle } from './hooks';

/** Settings of the person using the console (not of the platform): today, the phone alert for every paid sale of every seller (ADR-0045). */
export function PreferencesPage() {
  useAdminTitle(t('Preferences'));
  return (
    <>
      <PageHeader title={t('Preferences')} subtitle={t('How the console reaches you on this device.')} />
      <div className="stack">
        <SalesNotificationCard api={adminPushApi} scope="all" />
      </div>
    </>
  );
}
