import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../lib/context.js';
import { pendingMigrations } from '../db/migrate.js';

/**
 * Operational endpoints, outside `/api`, unauthenticated, never cached, not rate limited and not written to the request log.
 *
 *  - `GET /healthz`  liveness: the process is up and the event loop answers. No dependency is touched, so it can never be slow or flap.
 *  - `GET /readyz`   readiness: can this instance serve users? Database round trip, migrations, mail transport.
 *
 * Responses are minimal on purpose: fixed words only. No versions, hostnames, driver names, counts or error texts (those go to the logs).
 */

export type CheckState = 'ok' | 'fail';
export interface Readiness {
  status: 'ok' | 'degraded' | 'unavailable';
  checks: {
    database: 'ok' | 'fail';
    mail: 'ok' | 'degraded' | 'failing';
    migrations: 'ok' | 'pending' | 'fail';
  };
}

const DB_TIMEOUT_MS = 2000;

/** Rejects after `ms`; the timer never keeps the process alive and is always cleared. */
async function withTimeout<T>(p: Promise<T> | T, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      Promise.resolve(p),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkReadiness(ctx: Ctx, log?: { warn: (o: unknown, m?: string) => void }): Promise<Readiness> {
  // `await` works for a synchronous and for an asynchronous database layer alike.
  let database: Readiness['checks']['database'] = 'ok';
  try {
    await withTimeout(ctx.db.one('SELECT 1 AS ok'), DB_TIMEOUT_MS);
  } catch (e) {
    database = 'fail';
    log?.warn({ check: 'database', reason: (e as Error).message === 'timeout' ? 'timeout' : 'error' }, 'readiness: database check failed');
  }

  let migrationsState: Readiness['checks']['migrations'] = 'ok';
  if (database === 'ok') {
    try {
      const pending = (await withTimeout(pendingMigrations(ctx.db), DB_TIMEOUT_MS)).length;
      if (pending > 0) {
        migrationsState = 'pending';
        log?.warn({ check: 'migrations', pending }, 'readiness: migrations pending');
      }
    } catch {
      migrationsState = 'fail';
      log?.warn({ check: 'migrations' }, 'readiness: could not read the migrations table');
    }
  } else migrationsState = 'fail';

  const mail = ctx.mailer.health?.().state ?? 'ok';

  const status: Readiness['status'] =
    database !== 'ok' || migrationsState !== 'ok' || mail === 'failing' ? 'unavailable' : mail === 'degraded' ? 'degraded' : 'ok';
  return { status, checks: { database, mail, migrations: migrationsState } };
}

export async function healthRoutes(app: FastifyInstance, opts: { ctx: Ctx }): Promise<void> {
  const route = { config: { rateLimit: false as const }, logLevel: 'silent' as const };
  const noStore = { 'cache-control': 'no-store', pragma: 'no-cache' };

  app.get('/healthz', route, async (_req, reply) => reply.headers(noStore).send({ status: 'ok' }));

  app.get('/readyz', route, async (_req, reply) => {
    const r = await checkReadiness(opts.ctx, app.log);
    return reply
      .headers(noStore)
      .status(r.status === 'unavailable' ? 503 : 200)
      .send(r);
  });
}
