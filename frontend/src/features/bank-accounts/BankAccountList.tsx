import type { BankAccountDto, BankAccountStatus } from '@cashew/shared';
import { Badge, Button, type Tone } from '../../components/ui';
import { formatDate } from '../../lib/format';
import './bank-accounts.css';

export const BANK_STATUS_LABEL: Record<BankAccountStatus, string> = { in_review: 'In review', approved: 'Approved', rejected: 'Rejected' };
export const BANK_STATUS_TONE: Record<BankAccountStatus, Tone> = { in_review: 'warn', approved: 'good', rejected: 'bad' };

export interface BankAccountListProps {
  accounts: readonly BankAccountDto[];
  label?: string;
  /** Shows a Remove button per row. */
  onRemove?: (account: BankAccountDto) => void;
  /** Shows the added date, the review status and, for a rejected account, the reason. */
  detailed?: boolean;
}

export function BankAccountList({ accounts, label = 'Saved bank accounts', onRemove, detailed }: BankAccountListProps) {
  return (
    <ul className="bank-list" aria-label={label}>
      {accounts.map((b) => (
        <li key={b.id} className="bank-item">
          <div>
            <b>{b.label}</b>
            <span>
              {b.accountHolder} · {b.currency}
              {detailed && <> · Added {formatDate(b.createdAt)}</>}
            </span>
            {detailed && b.status === 'rejected' && b.rejectionReason && (
              <span className="bank-reason">Not approved: {b.rejectionReason}</span>
            )}
          </div>
          <div className="bank-item-end">
            {detailed && <Badge tone={BANK_STATUS_TONE[b.status]}>{BANK_STATUS_LABEL[b.status]}</Badge>}
            {onRemove && (
              <Button size="sm" variant="ghost" onClick={() => onRemove(b)} aria-label={`Remove account ${b.label}`}>
                Remove
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
