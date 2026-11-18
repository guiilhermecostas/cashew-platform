import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminFeeRateDto, AdminFeeRuleDto } from '@cashew/shared';
import { Badge, Button, Card, CardHeader, DataTable, EmptyState, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { msg, t } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { FEES_KEY, deleteFeeRule, useFees } from './api';
import { StaffActionDialog } from './components';
import { FeePreview } from './FeePreview';
import { FeeRuleDialog, type RuleDialogTarget } from './FeeRuleDialog';
import { currencyLabel, installmentsLabel, methodLabel, rateText } from './feeForm';
import { useStaff } from './session';

const SOURCE: Record<AdminFeeRateDto['source'], { label: string; tone: 'brand' | 'neutral' | 'warn' }> = {
  merchant: { label: msg('Custom'), tone: 'brand' },
  default: { label: msg('Default'), tone: 'neutral' },
  fallback: { label: msg('Built-in'), tone: 'warn' },
};

/** The two catch-all platform rates (every method, one currency, any installments) are what everything falls back to: edited, never removed. */
const isCatchAll = (r: AdminFeeRuleDto) => r.accountId === null && r.method === '*' && r.installments === 0 && r.currency !== '*';

/**
 * The fees of one merchant (`accountId`) or of the platform (`null`): the rates that were set, the rates that apply because of them, and a
 * calculator. Reading needs `fees:read`; changing needs `fees:manage` and a fresh authenticator code for each change (the dialogs ask).
 */
export function PricingEditor({ accountId }: { accountId: string | null }) {
  const { can } = useStaff();
  const manage = can('fees:manage');
  const qc = useQueryClient();
  const q = useFees(accountId);
  const [editing, setEditing] = useState<RuleDialogTarget | null>(null);
  const [removing, setRemoving] = useState<AdminFeeRuleDto | null>(null);
  const merchant = accountId !== null;

  if (q.isError)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load the fees')} />;

  const ruleColumns: Array<Column<AdminFeeRuleDto>> = [
    { key: 'method', header: t('Method'), cell: (r) => methodLabel(r.method) },
    { key: 'currency', header: t('Currency'), cell: (r) => currencyLabel(r.currency) },
    { key: 'installments', header: t('Installments'), cell: (r) => installmentsLabel(r.installments) },
    { key: 'rate', header: t('Rate'), cell: (r) => <strong>{rateText(r.percentBps, r.fixedAmount, r.currency)}</strong> },
    {
      key: 'updated',
      header: t('Last changed'),
      cell: (r) => (
        <div className="adm-cell">
          <span className="nowrap">{formatDateTime(r.updatedAt)}</span>
          {r.updatedBy && <span className="muted small trunc">{r.updatedBy}</span>}
        </div>
      ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('Actions')}</span>,
            align: 'right' as const,
            cell: (r: AdminFeeRuleDto) => (
              <span className="row">
                <Button
                  size="sm"
                  onClick={() => setEditing({ rule: r })}
                  aria-label={t('Change the rate for {what}', { what: describe(r) })}
                >
                  {t('Change')}
                </Button>
                {!isCatchAll(r) && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setRemoving(r)}
                    aria-label={t('Remove the rate for {what}', { what: describe(r) })}
                  >
                    {t('Remove')}
                  </Button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  const scheduleColumns: Array<Column<AdminFeeRateDto>> = [
    { key: 'method', header: t('Method'), cell: (r) => methodLabel(r.method) },
    { key: 'currency', header: t('Currency'), cell: (r) => r.currency },
    { key: 'installments', header: t('Installments'), cell: (r) => installmentsLabel(r.installments) },
    { key: 'rate', header: t('Rate'), cell: (r) => <strong>{rateText(r.percentBps, r.fixedAmount, r.currency)}</strong> },
    {
      key: 'source',
      header: t('Applies from'),
      cell: (r) => <Badge tone={SOURCE[r.source].tone}>{t(SOURCE[r.source].label)}</Badge>,
    },
  ];

  return (
    <div className="stack">
      <Card as="section" aria-label={merchant ? t('Custom rates') : t('Platform rates')}>
        <CardHeader
          title={merchant ? t('Custom rates') : t('Platform default rates')}
          subtitle={
            merchant
              ? t('Rates set for this merchant. Anything not listed here is charged the platform rate.')
              : t('Charged to every merchant that has no rate of its own. Percentage first, then the fixed amount.')
          }
          level={2}
          actions={
            manage ? (
              <Button variant="primary" onClick={() => setEditing({})}>
                {t('Add a rate')}
              </Button>
            ) : undefined
          }
        />
        <DataTable
          caption={merchant ? t('Custom rates of this merchant') : t('Platform default rates')}
          columns={ruleColumns}
          rows={q.data?.rules}
          loading={q.isPending}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              icon={null}
              title={merchant ? t('No custom rates') : t('No platform rates')}
              description={merchant ? t('This merchant pays the platform rates.') : t('Payments fall back to the built-in rates.')}
            />
          }
        />
      </Card>

      <section aria-label={t('Rates that apply')} className="stack stack-2">
        <h2 className="adm-h2">{merchant ? t('What this merchant pays') : t('What merchants without a custom rate pay')}</h2>
        <DataTable
          caption={t('Rates that apply to a single payment, and to the number of installments a rate names')}
          columns={scheduleColumns}
          rows={q.data?.schedule}
          loading={q.isPending}
          rowKey={(r) => `${r.method}|${r.currency}|${r.installments}`}
          empty={<EmptyState icon={null} title={t('Nothing to show')} />}
        />
      </section>

      <FeePreview accountId={accountId} />

      <FeeRuleDialog accountId={accountId} target={editing} onClose={() => setEditing(null)} />
      <StaffActionDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={t('Remove this rate?')}
        description={
          removing
            ? merchant
              ? t(
                  'This merchant will be charged the next matching rate for {what} instead. Payments that were already processed keep the rate they were charged.',
                  { what: describe(removing) },
                )
              : t(
                  'Merchants without a custom rate will be charged the next matching rate for {what} instead. Payments that were already processed keep the rate they were charged.',
                  { what: describe(removing) },
                )
            : ''
        }
        confirmLabel={t('Remove rate')}
        danger
        successTitle={t('Rate removed')}
        run={async () => {
          await deleteFeeRule(removing!.id);
          await qc.invalidateQueries({ queryKey: [...FEES_KEY] });
        }}
      />
    </div>
  );
}

const describe = (r: AdminFeeRuleDto) =>
  t('{method}, {currency}, {installments}', {
    method: methodLabel(r.method).toLowerCase(),
    currency: currencyLabel(r.currency),
    installments: r.installments === 0 ? t('any installments') : installmentsLabel(r.installments).toLowerCase(),
  });
