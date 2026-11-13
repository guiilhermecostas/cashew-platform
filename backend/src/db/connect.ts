import type { Env } from '../config/env.js';
import { Db } from './client.js';

/** The server's connection pool, from its validated environment. */
export const dbFromEnv = (
  env: Pick<Env, 'DATABASE_URL' | 'DATABASE_CA_CERT' | 'DATABASE_POOL_MAX' | 'DATABASE_STATEMENT_TIMEOUT_MS'>,
): Db =>
  new Db({
    url: env.DATABASE_URL,
    caCert: env.DATABASE_CA_CERT,
    poolMax: env.DATABASE_POOL_MAX,
    statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
  });
