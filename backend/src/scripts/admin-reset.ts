import { parseArgs } from 'node:util';
import { resetStaff } from '../modules/admin/provision.js';
import { printCredentials } from './admin-print.js';
import { openCtx } from './bootstrap.js';

const { values } = parseArgs({ options: { email: { type: 'string' } }, strict: true });
if (!values.email) {
  console.error(
    'Usage: npm run admin:reset -- --email <address>\n   on a server without dev tools (Render shell, the container): node backend/dist/admin-reset.js --email <address>',
  );
  process.exit(1);
}

const { ctx, close } = await openCtx({ allowProduction: true });
try {
  printCredentials('reset', await resetStaff(ctx, values.email));
} catch (e) {
  console.error(`Could not reset the staff member: ${e instanceof Error ? e.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await close();
}
