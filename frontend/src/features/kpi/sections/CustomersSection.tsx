import { KPI_MIN_CUSTOMER_PAYMENTS, safeRatio, type KpiReport } from '@cashew/shared';
import { formatNumber } from '../../../lib/format';
import { fixed, formatRate } from '../format';
import { SectionCard, Tile } from '../parts';
import { t } from '../../../i18n';

/** Who pays you, without knowing who they are: only counts are computed (on the server) and shown. */
export function CustomersSection({ r }: { r: KpiReport }) {
  const c = r.customers;
  const repeat = safeRatio(c.repeat, c.unique);
  const perCustomer = safeRatio(c.payments, c.unique);
  return (
    <SectionCard
      id="kpi-customers"
      title={t('Customers')}
      help={t('How many different customers paid, and how often they come back. No names or e-mail addresses are shown.')}
      empty={
        c.payments < KPI_MIN_CUSTOMER_PAYMENTS
          ? t('Not enough payments with a customer yet to say anything useful. This fills in once more customers have paid.')
          : null
      }
    >
      <div className="kpi-tiles kpi-tiles-sm">
        <Tile
          label={t('Paying customers')}
          info={t(
            'Different customers with at least one approved payment. The same e-mail address counts once, whatever its capitalisation.',
          )}
          value={formatNumber(c.unique)}
          caption={t('Unique')}
        />
        <Tile
          label={t('Repeat customers')}
          info={t('Customers who paid more than once in this period, as a share of paying customers.')}
          value={formatRate(repeat)}
          caption={`${formatNumber(c.repeat)} of ${formatNumber(c.unique)}`}
        />
        <Tile
          label={t('Payments per customer')}
          info={t('Approved payments with a customer divided by paying customers.')}
          value={perCustomer === null ? '—' : fixed(perCustomer, 1)}
          caption={t('Average')}
        />
      </div>
    </SectionCard>
  );
}
