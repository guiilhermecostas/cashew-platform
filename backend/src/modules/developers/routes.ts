import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { CreateApiKeyRequestSchema, type ApiKeyDto, type CreateApiKeyResponseSchema, type Mode } from '@cashew/shared';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { actorOf, requireAuth, requireKycApproved, requireNotBlocked, requireRecentAuth } from '../../plugins/guards.js';
import { assertTwoStepEnabled } from '../payments/payout-requirements.js';
import { verifyFreshCode } from '../payments/withdrawal-auth.js';
import { pixOutStateFor } from '../pix-out/terms.js';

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
  pix_out: boolean;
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
  pixOut: !!r.pix_out,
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
      'SELECT id, name, mode, prefix, last4, created_at, last_used_at, revoked_at, pix_out FROM api_keys WHERE account_id = ? ORDER BY created_at DESC, id DESC',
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
      // The PIX OUT permission (ADR-0034) is the most sensitive thing a key can carry: only the account OWNER can give it, with two-factor authentication and a fresh
      // authenticator code, and only while PIX OUT is on (staff allowed it AND the owner switched it on). Existing keys never get it afterwards.
      let totp: Awaited<ReturnType<typeof verifyFreshCode>> | undefined;
      if (body.pixOut) {
        const a = req.auth!;
        if (a.user.team_role !== 'owner')
          throw new AppError('forbidden', 'Only the account owner can create a key with the PIX OUT permission.', 403);
        if (!a.user.email_verified_at) throw new AppError('email_not_verified', 'Verify your email address first.', 403);
        assertTwoStepEnabled(a);
        const state = await pixOutStateFor(db, accountId);
        if (!state.staffEnabled || !state.merchantEnabled)
          throw new AppError('pix_out_not_enabled', 'Switch PIX OUT on in Settings before creating a key with its permission.', 403);
        totp = await verifyFreshCode(ctx, a.user, accountId, body.totpCode);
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
          'INSERT INTO api_keys (id, account_id, name, mode, prefix, last4, key_hash, created_at, pix_out) VALUES (?,?,?,?,?,?,?,?,?)',
          id,
          accountId,
          body.name,
          body.mode,
          prefix,
          secret.slice(-4),
          sha256(secret),
          now,
          !!body.pixOut,
        );
        if (totp) {
          // The code is spent in the same transaction that creates the key, after every rule has passed.
          const claim = await db.run(
            'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
            totp.step,
            totp.userId,
            totp.step,
          );
          if (claim.changes !== 1)
            throw new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });
        }
      });
      await audit.record('apikey.created', actorOf(req), { keyId: id, mode: body.mode, ...(body.pixOut ? { pixOut: true } : {}) });
      reply.status(201);
      return {
        key: {
          id,
          name: body.name,
          mode: body.mode,
          prefix,
          last4: secret.slice(-4),
          createdAt: now,
          lastUsedAt: null,
          revokedAt: null,
          pixOut: !!body.pixOut,
        },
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
