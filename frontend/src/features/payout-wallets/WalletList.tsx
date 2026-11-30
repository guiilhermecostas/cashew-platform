import { PAYOUT_NETWORK_META, type PayoutAccountDto, type PayoutAccountStatus } from '@cashew/shared';
import { Badge, Button, type Tone } from '../../components/ui';
import { t, tc, tServer } from '../../i18n';
import { formatDate } from '../../lib/format';
import './payout-wallets.css';

/** The review status of a wallet (a context: "aprovada", feminine, like the wallet). Getters, so each read is in the language of the screen. */
export const WALLET_STATUS_LABEL = {
  get in_review() {
    return tc('wallet status', 'In review');
  },
  get approved() {
    return tc('wallet status', 'Approved');
  },
  get rejected() {
    return tc('wallet status', 'Rejected');
  },
} as Record<PayoutAccountStatus, string>;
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
export function WalletList({ accounts, label, onRemove, detailed }: WalletListProps) {
  return (
    <ul className="wallet-list" aria-label={label ?? t('Saved wallets')}>
      {accounts.map((w) => (
        <li key={w.id} className="wallet-item">
          <div>
            <b>{w.name}</b>
            <span className="mono">{w.label}</span>
            <span>
              {w.kind === 'pix' || !w.network ? t('Pix key · BRL') : `${PAYOUT_NETWORK_META[w.network].name} · USDT`}
              {detailed && <> · {tc('wallet', 'Added {date}', { date: formatDate(w.createdAt) })}</>}
            </span>
            {detailed && w.status === 'rejected' && w.rejectionReason && (
              <span className="wallet-reason">{t('Not approved: {reason}', { reason: tServer(w.rejectionReason) })}</span>
            )}
          </div>
          <div className="wallet-item-end">
            {detailed && <Badge tone={WALLET_STATUS_TONE[w.status]}>{WALLET_STATUS_LABEL[w.status]}</Badge>}
            {onRemove && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onRemove(w)}
                aria-label={w.kind === 'pix' ? t('Remove Pix key {name}', { name: w.name }) : t('Remove wallet {name}', { name: w.name })}
              >
                {t('Remove')}
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
