import { Db } from './client.js';

/**
 * Connection of the ADMIN role (the schema owner: `postgres` on Supabase, the cluster superuser locally) for the one-off tools:
 * db:create, migrate, setup. The server never uses it; it is not part of the server's configuration.
 */
export function adminDbFromEnv(env: NodeJS.ProcessEnv = process.env): Db {
  const url = env.DATABASE_ADMIN_URL?.trim();
  if (!url) {
    console.error(
      'DATABASE_ADMIN_URL is not set. It is the connection URL of the schema owner (postgres on Supabase; see database/README.md).\n' +
        'Locally, `npm run dev:db` prints and `npm run setup` writes it into backend/.env.',
    );
    process.exit(1);
  }
  return new Db({ url, caCert: env.DATABASE_CA_CERT, poolMax: 2, statementTimeoutMs: 0, applicationName: 'cashew-admin' });
}
