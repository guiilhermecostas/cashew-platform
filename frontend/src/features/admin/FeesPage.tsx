import { PageHeader } from '../../components/ui';
import { useAdminTitle } from './hooks';
import { PricingEditor } from './PricingEditor';

/** Administration > Fees: the platform's default rates. A merchant's own rates are edited on its page (Merchants). */
export function FeesPage() {
  useAdminTitle('Fees');
  return (
    <>
      <PageHeader
        title="Fees"
        subtitle="The default rates, charged to every merchant that has no rate of its own. A change applies to payments created from then on."
      />
      <PricingEditor accountId={null} />
    </>
  );
}
