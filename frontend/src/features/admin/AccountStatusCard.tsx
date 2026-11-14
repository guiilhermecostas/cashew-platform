import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminMerchantDetailDto } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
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
      <Card as="section" aria-label="Account status">
        <CardHeader
          title="Account status"
          subtitle="A blocked account cannot request payouts, create payments or use the payments API."
          level={2}
          actions={
            can('merchants:block') ? (
              blocked ? (
                <Button onClick={() => setDialog('unblock')}>Unblock account</Button>
              ) : (
                <Button variant="danger" onClick={() => setDialog('block')}>
                  Block account
                </Button>
              )
            ) : undefined
          }
        />
        <CardBody>
          <KeyValues
            items={[
              { label: 'Status', value: <Badge tone={blocked ? 'bad' : 'good'}>{blocked ? 'Blocked' : 'Active'}</Badge> },
              ...(blocked
                ? [
                    { label: 'Blocked since', value: m.blockedAt ? formatDateTime(m.blockedAt) : null },
                    { label: 'Blocked by', value: m.blockedBy },
                    { label: 'Internal note', value: m.blockReason },
                  ]
                : []),
            ]}
          />
          {blocked && (
            <p className="muted small">
              The note is only visible to the team. The merchant sees that the account is blocked and is pointed to support.
            </p>
          )}
        </CardBody>
      </Card>

      <StaffActionDialog
        open={dialog === 'block'}
        onClose={() => setDialog(null)}
        title="Block this account?"
        description={`${m.owner.name} will not be able to request payouts or create payments, the payments API stops answering for this account, and a notice appears in their dashboard. They can still sign in, see their balances and refund payments. The merchant is e-mailed.`}
        confirmLabel="Block account"
        danger
        reason={{
          label: 'Internal note',
          hint: 'For the team only (300 characters at most). The merchant is not told the reason.',
          missing: 'Write why the account is being blocked',
        }}
        successTitle="Account blocked"
        run={async (reason) => {
          await blockMerchant(m.accountId, reason);
          await refresh();
        }}
      />
      <StaffActionDialog
        open={dialog === 'unblock'}
        onClose={() => setDialog(null)}
        title="Unblock this account?"
        description={`${m.owner.name} can request payouts and create payments again, and the payments API answers again. The merchant is e-mailed.`}
        confirmLabel="Unblock account"
        successTitle="Account unblocked"
        run={async () => {
          await unblockMerchant(m.accountId);
          await refresh();
        }}
      />
    </>
  );
}
