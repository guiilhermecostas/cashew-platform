import { type KycStateDto } from '@cashew/shared';
import { Card, Icon, LinkButton } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { useSession } from '../../lib/session';
import { BankAccountList } from '../bank-accounts/BankAccountList';
import './onboarding.css';

export function PendingView({ kyc }: { kyc: KycStateDto }) {
  return (
    <Card padded>
      <div className="hero" role="status" aria-live="polite">
        <div className="hero-icon pulse" data-tone="brand">
          <Icon name="shield" size={26} />
        </div>
        <h2>We’re reviewing your details</h2>
        <p>
          Thanks{kyc.submittedAt ? ` — we received your application on ${formatDateTime(kyc.submittedAt)}` : ''}. Verification usually takes
          a short while. We’ll email you as soon as there’s a decision. This page updates on its own.
        </p>
        <p className="small">Nothing needs your attention right now, and your application can’t be edited while it is being reviewed.</p>
        <div className="hero-actions">
          <LinkButton to="/home" variant="secondary">
            Back to Home
          </LinkButton>
        </div>
      </div>
    </Card>
  );
}

export function ApprovedView({ kyc }: { kyc: KycStateDto }) {
  const { account } = useSession();
  const { setMode, liveEnabled } = useMode();
  return (
    <div className="stack">
      <Card padded>
        <div className="hero">
          <div className="hero-icon" data-tone="good">
            <Icon name="success" size={28} />
          </div>
          <h2>You’re verified</h2>
          <p>
            Your identity is confirmed{kyc.reviewedAt ? ` (${formatDateTime(kyc.reviewedAt)})` : ''}. Live mode, live API keys and payouts
            are now unlocked.
          </p>
          <div className="hero-actions">
            <LinkButton
              to="/home"
              variant="primary"
              onClick={() => {
                if (account?.liveEnabled) setMode('live');
              }}
            >
              {liveEnabled ? 'Switch to Live mode' : 'Go to Home'}
            </LinkButton>
            {liveEnabled && (
              <LinkButton to="/home" variant="secondary">
                Stay in Test mode
              </LinkButton>
            )}
            <LinkButton to="/developers" variant="ghost">
              Create a live API key
            </LinkButton>
          </div>
        </div>
      </Card>
      <Card padded>
        <div className="row between wrap">
          <h2 style={{ fontSize: 16, margin: 0 }}>Payout accounts</h2>
          <LinkButton to="/settings?tab=payouts" size="sm" variant={kyc.bankAccounts.length === 0 ? 'primary' : 'secondary'}>
            {kyc.bankAccounts.length === 0 ? 'Add a bank account' : 'Manage payout accounts'}
          </LinkButton>
        </div>
        {kyc.bankAccounts.length > 0 ? (
          <div style={{ marginTop: 12 }}>
            <BankAccountList accounts={kyc.bankAccounts} detailed />
          </div>
        ) : (
          <p className="muted small" style={{ margin: '8px 0 0' }}>
            Live payouts need a bank account in the currency you pay out. Add one in Settings.
          </p>
        )}
      </Card>
    </div>
  );
}
