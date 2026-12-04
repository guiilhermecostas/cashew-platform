import { ADMIN_GRANTS } from './0002_admin_console.js';
import { FEE_GRANTS } from './0003_fee_rules.js';
import { ACQUIRER_GRANTS } from './0007_acquirer_credentials.js';
import { ENGAGEMENT_GRANTS } from './0008_notifications_campaigns.js';
import { MBWAY_GRANTS } from './0010_mbway.js';
import { CRYPTO_GRANTS } from './0013_crypto_audit_privacy.js';
import { STAFF_INVITE_GRANTS } from './0014_staff_invites.js';
import { TEAM_GRANTS } from './0015_team.js';
import { CHARGEBACK_GRANTS } from './0017_chargebacks.js';
import { RESERVE_GRANTS } from './0018_reserves.js';
import { FACE_GRANTS } from './0019_face_verification.js';
import { PIX_GRANTS } from './0020_pix_brl.js';
import { STAFF_RESET_GRANTS } from './0023_staff_reset.js';
import { PUSH_GRANTS } from './0024_push.js';
import { WEBHOOK_LOG_GRANTS } from './0016_webhook_logs.js';
import { USDT_GRANTS } from './0005_usdt_payouts.js';
import { APP_GRANTS as BASELINE_GRANTS } from './0001_init.js';

/** Every table of the schema and what the application role may do on it (the baseline's tables plus the later migrations'). */
export const ALL_APP_GRANTS: Record<string, string> = {
  ...BASELINE_GRANTS,
  ...ADMIN_GRANTS,
  ...FEE_GRANTS,
  ...USDT_GRANTS,
  ...ACQUIRER_GRANTS,
  ...ENGAGEMENT_GRANTS,
  ...MBWAY_GRANTS,
  ...CRYPTO_GRANTS,
  ...STAFF_INVITE_GRANTS,
  ...TEAM_GRANTS,
  ...WEBHOOK_LOG_GRANTS,
  ...CHARGEBACK_GRANTS,
  ...RESERVE_GRANTS,
  ...FACE_GRANTS,
  ...PIX_GRANTS,
  ...STAFF_RESET_GRANTS,
  ...PUSH_GRANTS,
};
