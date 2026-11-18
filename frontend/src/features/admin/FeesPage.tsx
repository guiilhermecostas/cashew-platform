import { PageHeader } from '../../components/ui';
import { t } from '../../i18n';
import { useAdminTitle } from './hooks';
import { PricingEditor } from './PricingEditor';

/** Administration > Fees: the platform's default rates. A merchant's own rates are edited on its page (Merchants). */
export function FeesPage() {
  useAdminTitle(t('Fees'));
  return (
    <>
      <PageHeader
        title={t('Fees')}
        subtitle={t(
          'The default rates, charged to every merchant that has no rate of its own. A change applies to payments created from then on.',
        )}
      />
      <PricingEditor accountId={null} />
    </>
  );
}
