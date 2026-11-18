import { type KycStateDto } from '@cashew/shared';
import { Card, Icon, LinkButton } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { useSession } from '../../lib/session';
import { WalletList } from '../payout-wallets/WalletList';
import { FaceStatusCard } from './FaceStatusCard';
import { waitsForFace } from './faceState';
import './onboarding.css';
import { t } from '../../i18n';

export function PendingView({ kyc }: { kyc: KycStateDto }) {
  // For a Brazilian application the review also waits for the face video: do not tell the person that nothing needs their attention.
  const needsFace = waitsForFace(kyc);
  return (
    <div className="stack">
      <Card padded>
        <div className="hero" role="status" aria-live="polite">
          <div className="hero-icon pulse" data-tone="brand">
            <Icon name="shield" size={26} />
          </div>
          <h2>{t('We’re reviewing your details')}</h2>
          <p>
            {kyc.submittedAt
              ? t(
                  'Thanks — we received your application on {date}. Verification usually takes a short while. We’ll email you as soon as there’s a decision. This page updates on its own.',
                  { date: formatDateTime(kyc.submittedAt) },
                )
              : t(
                  'Thanks. Verification usually takes a short while. We’ll email you as soon as there’s a decision. This page updates on its own.',
                )}
          </p>
          <p className="small">
            {needsFace
              ? t(
                  'One step is left on your side: the face verification below. Your application can’t be edited while it is being reviewed.',
                )
              : t('Nothing needs your attention right now, and your application can’t be edited while it is being reviewed.')}
          </p>
          <div className="hero-actions">
            <LinkButton to="/home" variant="secondary">
              {t('Back to Home')}
            </LinkButton>
          </div>
        </div>
      </Card>
      {kyc.face?.required && <FaceStatusCard face={kyc.face} />}
    </div>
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
          <h2>{t('You’re verified')}</h2>
          <p>
            {kyc.reviewedAt
              ? t('Your identity is confirmed ({date}). Live mode, live API keys and payouts are now unlocked.', {
                  date: formatDateTime(kyc.reviewedAt),
                })
              : t('Your identity is confirmed. Live mode, live API keys and payouts are now unlocked.')}
          </p>
          <div className="hero-actions">
            <LinkButton
              to="/home"
              variant="primary"
              onClick={() => {
                if (account?.liveEnabled) setMode('live');
              }}
            >
              {liveEnabled ? t('Switch to Live mode') : t('Go to Home')}
            </LinkButton>
            {liveEnabled && (
              <LinkButton to="/home" variant="secondary">
                {t('Stay in Test mode')}
              </LinkButton>
            )}
            <LinkButton to="/developers" variant="ghost">
              {t('Create a live API key')}
            </LinkButton>
          </div>
        </div>
      </Card>
      <Card padded>
        <div className="row between wrap">
          <h2 style={{ fontSize: 16, margin: 0 }}>{t('Payout wallets')}</h2>
          <LinkButton to="/settings?tab=payouts" size="sm" variant={kyc.payoutAccounts.length === 0 ? 'primary' : 'secondary'}>
            {kyc.payoutAccounts.length === 0 ? t('Add a wallet') : t('Manage payout wallets')}
          </LinkButton>
        </div>
        {kyc.payoutAccounts.length > 0 ? (
          <div style={{ marginTop: 12 }}>
            <WalletList accounts={kyc.payoutAccounts} detailed />
          </div>
        ) : (
          <p className="muted small" style={{ margin: '8px 0 0' }}>
            {t('Live withdrawals are paid in USDT and need an approved wallet. Add one in Settings.')}
          </p>
        )}
      </Card>
    </div>
  );
}
