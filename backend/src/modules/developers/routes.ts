import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { CreateApiKeyRequestSchema, type ApiKeyDto, type CreateApiKeyResponseSchema, type Mode } from '@cashew/shared';
import { Errors, parse } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { actorOf, requireAuth, requireKycApproved, requireNotBlocked, requireRecentAuth } from '../../plugins/guards.js';

const MAX_ACTIVE_KEYS = 10;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

interface KeyRow {
  id: string;
  name: string;
  mode: Mode;
  prefix: string;
  last4: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

const keyDto = (r: KeyRow): ApiKeyDto => ({
  id: r.id,
  name: r.name,
  mode: r.mode,
  prefix: r.prefix,
  last4: r.last4,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  revokedAt: r.revoked_at,
});

/** API keys (webhook endpoints live in modules/webhooks). Every statement is scoped by the session's account id, so foreign ids simply do not exist (404). */
export async function developerRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { db, env, audit } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  app.addHook('preHandler', requireAuth);

  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw Errors.notFound();
    return id;
  };

  // ── API keys ────────────────────────────────────────────────────────────
  app.get('/keys', async (req) => {
    const rows = await db.all<KeyRow>(
      'SELECT id, name, mode, prefix, last4, created_at, last_used_at, revoked_at FROM api_keys WHERE account_id = ? ORDER BY created_at DESC, id DESC',
      req.auth!.account.id,
    );
    return { data: rows.map(keyDto) };
  });

  app.post(
    '/keys',
    { preHandler: requireNotBlocked, config: lim(10, '1 hour') },
    async (req, reply): Promise<z.infer<typeof CreateApiKeyResponseSchema>> => {
      const body = parse(CreateApiKeyRequestSchema, req.body);
      const accountId = req.auth!.account.id;
      if (body.mode === 'live') {
        await requireKycApproved.call(app, req, reply);
        await requireRecentAuth.call(app, req, reply);
      }

      const id = newId('key');
      const prefix = `sk_${body.mode}_`;
      const secret = prefix + randomToken(32);
      const now = new Date().toISOString();
      await db.tx(async () => {
        await db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', accountId); // serialises the active-key count check of one account
        const n = (await db.one<{ n: number }>(
          'SELECT COUNT(*) AS n FROM api_keys WHERE account_id = ? AND revoked_at IS NULL',
          accountId,
        ))!.n;
        if (Number(n) >= MAX_ACTIVE_KEYS)
          throw Errors.conflict(`You can have at most ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.`);
        // Only the hash is stored. The secret leaves this function exactly once, in the response below.
        await db.run(
          'INSERT INTO api_keys (id, account_id, name, mode, prefix, last4, key_hash, created_at) VALUES (?,?,?,?,?,?,?,?)',
          id,
          accountId,
          body.name,
          body.mode,
          prefix,
          secret.slice(-4),
          sha256(secret),
          now,
        );
      });
      await audit.record('apikey.created', actorOf(req), { keyId: id, mode: body.mode });
      reply.status(201);
      return {
        key: { id, name: body.name, mode: body.mode, prefix, last4: secret.slice(-4), createdAt: now, lastUsedAt: null, revokedAt: null },
        secret,
      };
    },
  );

  app.delete('/keys/:id', async (req) => {
    const id = idParam(req);
    const accountId = req.auth!.account.id;
    if (!(await db.one('SELECT 1 FROM api_keys WHERE id = ? AND account_id = ?', id, accountId)))
      throw Errors.notFound('API key not found.');
    const r = await db.run(
      'UPDATE api_keys SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL',
      new Date().toISOString(),
      id,
      accountId,
    );
    if (r.changes === 1) await audit.record('apikey.revoked', actorOf(req), { keyId: id });
    return { ok: true };
  });
}
