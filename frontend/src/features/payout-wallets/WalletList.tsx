import { PAYOUT_NETWORK_META, type PayoutAccountDto, type PayoutAccountStatus } from '@cashew/shared';
import { Badge, Button, type Tone } from '../../components/ui';
import { formatDate } from '../../lib/format';
import './payout-wallets.css';

export const WALLET_STATUS_LABEL: Record<PayoutAccountStatus, string> = {
  in_review: 'In review',
  approved: 'Approved',
  rejected: 'Rejected',
};
export const WALLET_STATUS_TONE: Record<PayoutAccountStatus, Tone> = { in_review: 'warn', approved: 'good', rejected: 'bad' };

export interface WalletListProps {
  accounts: readonly PayoutAccountDto[];
  label?: string;
  /** Shows a Remove button per row. */
  onRemove?: (account: PayoutAccountDto) => void;
  /** Shows the added date, the review status and, for a rejected wallet, the reason. */
  detailed?: boolean;
}

/** The merchant's payout wallets: the name they gave it, the network and the MASKED address. The full address is never on the page. */
export function WalletList({ accounts, label = 'Saved wallets', onRemove, detailed }: WalletListProps) {
  return (
    <ul className="wallet-list" aria-label={label}>
      {accounts.map((w) => (
        <li key={w.id} className="wallet-item">
          <div>
            <b>{w.name}</b>
            <span className="mono">{w.label}</span>
            <span>
              {PAYOUT_NETWORK_META[w.network].name} · USDT
              {detailed && <> · Added {formatDate(w.createdAt)}</>}
            </span>
            {detailed && w.status === 'rejected' && w.rejectionReason && (
              <span className="wallet-reason">Not approved: {w.rejectionReason}</span>
            )}
          </div>
          <div className="wallet-item-end">
            {detailed && <Badge tone={WALLET_STATUS_TONE[w.status]}>{WALLET_STATUS_LABEL[w.status]}</Badge>}
            {onRemove && (
              <Button size="sm" variant="ghost" onClick={() => onRemove(w)} aria-label={`Remove wallet ${w.name}`}>
                Remove
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
