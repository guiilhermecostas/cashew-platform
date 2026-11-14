import { useQuery } from '@tanstack/react-query';
import { CURRENCIES, type PricingRowDto } from '@cashew/shared';
import { Banner, Button, Card, CardHeader, DataTable, EmptyState, type Column } from '../../components/ui';
import { installmentsLabel, methodLabel, rateText } from '../../lib/fees';
import { getPricing, pricingKey } from './api';
import './settings.css';

const columns: Array<Column<PricingRowDto>> = [
  { key: 'method', header: 'Payment method', cell: (r) => methodLabel(r.method) },
  { key: 'installments', header: 'Installments', cell: (r) => installmentsLabel(r.installments) },
  {
    key: 'rate',
    header: 'Fee per successful payment',
    align: 'right',
    cell: (r) => <strong>{rateText(r.percentBps, r.fixedAmount, r.currency)}</strong>,
  },
];

/**
 * Settings > Pricing (read-only): the fee charged on every successful payment, by currency. The fee is the percentage of the amount first, then the
 * fixed amount. Rates are set by Cash.ew; a payment keeps the rate it was charged even if the rate changes later.
 */
export function PricingPanel() {
  const q = useQuery({ queryKey: pricingKey, queryFn: getPricing, staleTime: 0 });
  const rows = q.data?.data ?? [];
  return (
    <div className="settings">
      {q.isError && (
        <Banner
          tone="bad"
          title="We couldn’t load your pricing"
          actions={
            <Button size="sm" onClick={() => void q.refetch()}>
              Try again
            </Button>
          }
        >
          {q.error.message}
        </Banner>
      )}
      {!q.isError &&
        CURRENCIES.map((currency) => (
          <Card key={currency} as="section" aria-label={`${currency} pricing`}>
            <CardHeader
              title={`${currency} payments`}
              subtitle="The fee is the percentage of the amount first, then the fixed amount. Payments already processed keep the rate they were charged."
            />
            <DataTable
              caption={`Fees for ${currency} payments`}
              columns={columns}
              rows={q.data ? rows.filter((r) => r.currency === currency) : undefined}
              loading={q.isPending}
              rowKey={(r) => `${r.method}|${r.installments}`}
              empty={<EmptyState icon={null} title="No pricing to show" />}
            />
          </Card>
        ))}
    </div>
  );
}
