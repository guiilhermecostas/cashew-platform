import { parseArgs } from 'node:util';
import { anonymizeAccount } from '../modules/privacy/account-data.js';
import { openCtx } from './bootstrap.js';

/**
 * Ends a person's presence in the data without breaking the books (an erasure request: docs/privacy-operations.md). IRREVERSIBLE.
 *   npm run account:anonymize -- --account acct_... --confirm acct_... [--force]
 * The account id must be typed twice. It refuses while there is a live balance or an open withdrawal (--force overrides: only when the money is settled
 * outside the platform).
 */
const { values } = parseArgs({
  options: { account: { type: 'string' }, confirm: { type: 'string' }, force: { type: 'boolean' } },
  strict: true,
});
if (!values.account || values.confirm !== values.account) {
  console.error('Usage: npm run account:anonymize -- --account <account id> --confirm <the same account id> [--force]');
  process.exit(1);
}
const { ctx, close } = await openCtx({ allowProduction: true });
try {
  const r = await anonymizeAccount(ctx, values.account, { force: !!values.force });
  console.log(
    `Anonymized ${values.account}: ${r.users} user(s), ${r.documents} document(s) and ${r.faceRecordings} face recording(s) removed, ${r.apiKeysRevoked} API key(s) revoked, ${r.webhookEndpointsRemoved} webhook endpoint(s) removed. The account is blocked.`,
  );
} catch (e) {
  console.error(`Could not anonymize the account: ${e instanceof Error ? e.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await close();
}
