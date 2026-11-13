/**
 * Creates the tables in an EMPTY database from database/schema.sql, using the ADMIN role (DATABASE_ADMIN_URL).
 *   npm run db:create
 * Refuses to touch a database that already has tables. The application role (cashew_app) must exist first: create it with database/app-role.sql,
 * or - for a local database - let this tool create it from the password in DATABASE_URL (only when DATABASE_URL points at 127.0.0.1 / localhost).
 * Needs no secrets besides the database URLs. See database/README.md.
 */
import { appRoleExists, applySchemaFile, ensureAppRole, hasUserTables } from '../db/provision.js';
import { adminDbFromEnv } from '../db/admin.js';
import { parseDatabaseUrl } from '../config/env.js';

const admin = adminDbFromEnv();
try {
  if (await hasUserTables(admin)) {
    console.error(
      'Refusing to touch this database: it already has tables. Use an empty database (or `npm run migrate` to update an existing one).',
    );
    process.exit(1);
  }
  if (!(await appRoleExists(admin))) {
    const app = process.env.DATABASE_URL ? parseDatabaseUrl(process.env.DATABASE_URL) : null;
    const local = app && ['127.0.0.1', 'localhost', '::1'].includes(app.host);
    if (!app || !local || !app.password) {
      console.error('The role cashew_app does not exist yet: run database/app-role.sql first (see database/README.md).');
      process.exit(1);
    }
    await ensureAppRole(admin, app.password);
    console.log('Created the role cashew_app (local database, password taken from DATABASE_URL).');
  }
  await applySchemaFile(admin);
  const n = (await admin.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname = 'public'"))?.n ?? 0;
  console.log(`Created the schema from database/schema.sql (${n} tables).`);
} catch (e) {
  console.error('Could not create the schema:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await admin.close();
}
