import { parseArgs } from 'node:util';
import { adminDbFromEnv } from '../db/admin.js';
import { reencryptAll, reencryptDone } from '../db/reencrypt.js';
import { Keyring } from '../lib/keyring.js';

/**
 * Re-encrypts everything under the ACTIVE key of the key ring (ADR-0023, docs/runbooks/key-rotation.md).
 *
 *   npm run crypto:reencrypt -- --dry-run     only count what is not under the active key (changes nothing)
 *   npm run crypto:reencrypt                  rewrite it (idempotent, resumable, safe next to the running server)
 *
 * Environment: DATABASE_ADMIN_URL (the owner role: the integrity triggers forbid the application role to rewrite wallet addresses and withdrawal
 * snapshots), ENCRYPTION_KEYRING / ENCRYPTION_ACTIVE / ENCRYPTION_KEY (the same keys the server uses), UPLOAD_DIR (the folder of the identity documents).
 * It does not read the server's other settings, so it can run from an operator's machine against production.
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, batch: { type: 'string' } }, strict: true });

const ring = Keyring.parse({
  keyring: process.env.ENCRYPTION_KEYRING,
  active: process.env.ENCRYPTION_ACTIVE,
  legacy: process.env.ENCRYPTION_KEY,
});
if (typeof ring === 'string') {
  console.error(`Cannot read the encryption keys: ${ring}`);
  process.exit(1);
}
const db = adminDbFromEnv();
try {
  const reports = await reencryptAll(
    db,
    { encryptionKey: ring, UPLOAD_DIR: process.env.UPLOAD_DIR ?? './data/uploads' },
    { dryRun: !!values['dry-run'], batch: values.batch ? Number(values.batch) : 200, log: (l) => console.log(l) },
  );
  console.log(`\nActive key: ${ring.activeKid} (keys in the ring: ${ring.kids().join(', ')})`);
  if (values['dry-run']) console.log('Dry run: nothing was changed.');
  else if (reencryptDone(reports))
    console.log('Done: nothing is left on another key. The old key can be removed once every backup that contains it has expired.');
  else {
    console.log('Not finished: see the lines above (failed / left). Fix the cause and run it again: it picks up where it stopped.');
    process.exitCode = 2;
  }
} finally {
  await db.close();
}
