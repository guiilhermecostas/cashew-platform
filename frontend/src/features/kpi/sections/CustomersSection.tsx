import { KPI_MIN_CUSTOMER_PAYMENTS, safeRatio, type KpiReport } from '@cashew/shared';
import { formatNumber } from '../../../lib/format';
import { formatRate } from '../format';
import { SectionCard, Tile } from '../parts';

/** Who pays you, without knowing who they are: only counts are computed (on the server) and shown. */
export function CustomersSection({ r }: { r: KpiReport }) {
  const c = r.customers;
  const repeat = safeRatio(c.repeat, c.unique);
  const perCustomer = safeRatio(c.payments, c.unique);
  return (
    <SectionCard
      id="kpi-customers"
      title="Customers"
      help="How many different customers paid, and how often they come back. No names or e-mail addresses are shown."
      empty={
        c.payments < KPI_MIN_CUSTOMER_PAYMENTS
          ? 'Not enough payments with a customer yet to say anything useful. This fills in once more customers have paid.'
          : null
      }
    >
      <div className="kpi-tiles kpi-tiles-sm">
        <Tile
          label="Paying customers"
          info="Different customers with at least one approved payment. The same e-mail address counts once, whatever its capitalisation."
          value={formatNumber(c.unique)}
          caption="Unique"
        />
        <Tile
          label="Repeat customers"
          info="Customers who paid more than once in this period, as a share of paying customers."
          value={formatRate(repeat)}
          caption={`${formatNumber(c.repeat)} of ${formatNumber(c.unique)}`}
        />
        <Tile
          label="Payments per customer"
          info="Approved payments with a customer divided by paying customers."
          value={perCustomer === null ? '—' : perCustomer.toFixed(1)}
          caption="Average"
        />
      </div>
    </SectionCard>
  );
}
