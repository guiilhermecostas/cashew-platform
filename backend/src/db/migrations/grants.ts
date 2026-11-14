import { ADMIN_GRANTS } from './0002_admin_console.js';
import { FEE_GRANTS } from './0003_fee_rules.js';
import { USDT_GRANTS } from './0005_usdt_payouts.js';
import { APP_GRANTS as BASELINE_GRANTS } from './0001_init.js';

/** Every table of the schema and what the application role may do on it (the baseline's tables plus the later migrations'). */
export const ALL_APP_GRANTS: Record<string, string> = { ...BASELINE_GRANTS, ...ADMIN_GRANTS, ...FEE_GRANTS, ...USDT_GRANTS };
