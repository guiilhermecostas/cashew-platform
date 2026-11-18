import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminMerchantDetailDto } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { t } from '../../i18n';
import { ADMIN_KEY, blockMerchant, unblockMerchant } from './api';
import { KeyValues, StaffActionDialog } from './components';
import { useStaff } from './session';

/**
 * "Account status" of a merchant (ADR-0016): Active or Blocked, since when, by whom and why (the note is for the team only: the merchant is never
 * shown it), with the buttons that change it. The buttons exist only for roles with `merchants:block`; every change asks for a fresh authenticator
 * code and a confirmation, and the reason of a block is required.
 */
export function AccountStatusCard({
  merchant: m,
}: {
  merchant: Pick<AdminMerchantDetailDto, 'accountId' | 'blockedAt' | 'blockedBy' | 'blockReason'> & { owner: { name: string } };
}) {
  const { can } = useStaff();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<'block' | 'unblock' | null>(null);
  const blocked = !!m.blockedAt;
  const refresh = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });

  return (
    <>
      <Card as="section" aria-label={t('Account status')}>
        <CardHeader
          title={t('Account status')}
          subtitle={t('A blocked account cannot request payouts, create payments or use the payments API.')}
          level={2}
          actions={
            can('merchants:block') ? (
              blocked ? (
                <Button onClick={() => setDialog('unblock')}>{t('Unblock account')}</Button>
              ) : (
                <Button variant="danger" onClick={() => setDialog('block')}>
                  {t('Block account')}
                </Button>
              )
            ) : undefined
          }
        />
        <CardBody>
          <KeyValues
            items={[
              { label: t('Status'), value: <Badge tone={blocked ? 'bad' : 'good'}>{blocked ? t('Blocked') : t('Active')}</Badge> },
              ...(blocked
                ? [
                    { label: t('Blocked since'), value: m.blockedAt ? formatDateTime(m.blockedAt) : null },
                    { label: t('Blocked by'), value: m.blockedBy },
                    { label: t('Internal note'), value: m.blockReason },
                  ]
                : []),
            ]}
          />
          {blocked && (
            <p className="muted small">
              {t('The note is only visible to the team. The merchant sees that the account is blocked and is pointed to support.')}
            </p>
          )}
        </CardBody>
      </Card>

      <StaffActionDialog
        open={dialog === 'block'}
        onClose={() => setDialog(null)}
        title={t('Block this account?')}
        description={t(
          '{name} will not be able to request payouts or create payments, the payments API stops answering for this account, and a notice appears in their dashboard. They can still sign in, see their balances and refund payments. The merchant is e-mailed.',
          { name: m.owner.name },
        )}
        confirmLabel={t('Block account')}
        danger
        reason={{
          label: t('Internal note'),
          hint: t('For the team only (300 characters at most). The merchant is not told the reason.'),
          missing: t('Write why the account is being blocked'),
        }}
        successTitle={t('Account blocked')}
        run={async (reason) => {
          await blockMerchant(m.accountId, reason);
          await refresh();
        }}
      />
      <StaffActionDialog
        open={dialog === 'unblock'}
        onClose={() => setDialog(null)}
        title={t('Unblock this account?')}
        description={t(
          '{name} can request payouts and create payments again, and the payments API answers again. The merchant is e-mailed.',
          {
            name: m.owner.name,
          },
        )}
        confirmLabel={t('Unblock account')}
        successTitle={t('Account unblocked')}
        run={async () => {
          await unblockMerchant(m.accountId);
          await refresh();
        }}
      />
    </>
  );
}
