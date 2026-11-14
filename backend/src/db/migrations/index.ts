import { m0001 } from './0001_init.js';
import { m0002 } from './0002_admin_console.js';
import { m0003 } from './0003_fee_rules.js';
import { m0004 } from './0004_account_block.js';
import { m0005 } from './0005_usdt_payouts.js';
import { m0006 } from './0006_kyc_document_kinds.js';

/** Append-only. Never edit a migration that has shipped — add a new one. */
export const migrations: { id: string; sql: string }[] = [
  { id: '0001_init', sql: m0001 },
  { id: '0002_admin_console', sql: m0002 },
  { id: '0003_fee_rules', sql: m0003 },
  { id: '0004_account_block', sql: m0004 },
  { id: '0005_usdt_payouts', sql: m0005 },
  { id: '0006_kyc_document_kinds', sql: m0006 },
];
