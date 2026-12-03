import { m0001 } from './0001_init.js';
import { m0002 } from './0002_admin_console.js';
import { m0003 } from './0003_fee_rules.js';
import { m0004 } from './0004_account_block.js';
import { m0005 } from './0005_usdt_payouts.js';
import { m0006 } from './0006_kyc_document_kinds.js';
import { m0007 } from './0007_acquirer_credentials.js';
import { m0008 } from './0008_notifications_campaigns.js';
import { m0010 } from './0010_mbway.js';
import { m0011 } from './0011_db_integrity.js';
import { m0012 } from './0012_http_hardening.js';
import { m0013 } from './0013_crypto_audit_privacy.js';
import { m0014 } from './0014_staff_invites.js';
import { m0015 } from './0015_team.js';
import { m0016 } from './0016_webhook_logs.js';
import { m0017 } from './0017_chargebacks.js';
import { m0018 } from './0018_reserves.js';
import { m0019 } from './0019_face_verification.js';
import { m0020 } from './0020_pix_brl.js';
import { m0021 } from './0021_pix_payouts.js';
import { m0022 } from './0022_face_recheck.js';
import { m0023 } from './0023_staff_reset.js';

/** Append-only. Never edit a migration that has shipped — add a new one. */
export const migrations: { id: string; sql: string }[] = [
  { id: '0001_init', sql: m0001 },
  { id: '0002_admin_console', sql: m0002 },
  { id: '0003_fee_rules', sql: m0003 },
  { id: '0004_account_block', sql: m0004 },
  { id: '0005_usdt_payouts', sql: m0005 },
  { id: '0006_kyc_document_kinds', sql: m0006 },
  { id: '0007_acquirer_credentials', sql: m0007 },
  { id: '0008_notifications_campaigns', sql: m0008 },
  { id: '0010_mbway', sql: m0010 },
  { id: '0011_db_integrity', sql: m0011 },
  { id: '0012_http_hardening', sql: m0012 },
  { id: '0013_crypto_audit_privacy', sql: m0013 },
  { id: '0014_staff_invites', sql: m0014 },
  { id: '0015_team', sql: m0015 },
  { id: '0016_webhook_logs', sql: m0016 },
  { id: '0017_chargebacks', sql: m0017 },
  { id: '0018_reserves', sql: m0018 },
  { id: '0019_face_verification', sql: m0019 },
  { id: '0020_pix_brl', sql: m0020 },
  { id: '0021_pix_payouts', sql: m0021 },
  { id: '0022_face_recheck', sql: m0022 },
  { id: '0023_staff_reset', sql: m0023 },
];
