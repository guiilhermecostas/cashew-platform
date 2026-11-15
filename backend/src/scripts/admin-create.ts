import { parseArgs } from 'node:util';
import { createStaff } from '../modules/admin/provision.js';
import { printCredentials } from './admin-print.js';
import { openCtx } from './bootstrap.js';

const USAGE =
  'Usage: npm run admin:create -- --email <address> --name "<full name>" --role <support|reviewer|admin>\n' +
  '       npm run admin:create -- --email <address> --name "<full name>" --permissions merchants:read,payments:read,...\n' +
  '   (admin = full access; --permissions hands out exactly that list, plus what each permission needs)\n' +
  '   on a server without dev tools (Render shell, the container): node backend/dist/admin-create.js ... (same options)';
const { values } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, permissions: { type: 'string' } },
  strict: true,
});
if (!values.email || !values.name || (!values.role && !values.permissions) || (values.role && values.permissions)) {
  console.error(USAGE);
  process.exit(1);
}

const { ctx, close } = await openCtx({ allowProduction: true });
try {
  printCredentials(
    'created',
    await createStaff(ctx, {
      email: values.email,
      name: values.name,
      ...(values.role
        ? { role: values.role }
        : {
            permissions: values
              .permissions!.split(',')
              .map((p) => p.trim())
              .filter(Boolean),
          }),
    }),
  );
} catch (e) {
  console.error(`Could not create the staff member: ${e instanceof Error ? e.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await close();
}
