import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { exportAccount } from '../modules/privacy/account-data.js';
import { openCtx } from './bootstrap.js';

/**
 * Everything the platform holds about one account, as JSON (a data-subject access request: docs/privacy-operations.md).
 *   npm run account:export -- --account acct_... [--out file.json]
 * Without --out the JSON goes to the terminal. The file is written readable by its owner only. Contains personal data: deliver it over a private channel.
 */
const { values } = parseArgs({ options: { account: { type: 'string' }, out: { type: 'string' } }, strict: true });
if (!values.account) {
  console.error('Usage: npm run account:export -- --account <account id> [--out <file.json>]');
  process.exit(1);
}
const { ctx, close } = await openCtx({ allowProduction: true });
try {
  const json = JSON.stringify(await exportAccount(ctx, values.account), null, 2);
  if (values.out) {
    await writeFile(values.out, json + '\n', { mode: 0o600 });
    console.log(`Written to ${values.out} (mode 600).`);
  } else console.log(json);
} catch (e) {
  console.error(`Could not export the account: ${e instanceof Error ? e.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await close();
}
