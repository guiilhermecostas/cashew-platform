import * as webpush from 'web-push';
import { PUSH_MAX_DEVICES, type PushConfigDto, type PushLang, type PushSubscribeRequest } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField, sha256 } from '../../lib/crypto.js';
import { isUniqueViolation } from '../../db/client.js';
import { newId } from '../../lib/ids.js';
import { permissionsOfUser, type UserRow } from '../../lib/session.js';
import { staffPermissions } from '../admin/access.js';
import { isPushEndpoint } from './endpoint.js';
import { salePayload, testPayload, type PushPayload } from './texts.js';

/**
 * Sale notifications on the phone (ADR-0045).
 *
 * Who gets a sale: the people of the seller's account who may read payments (`payments:read`), and the staff who may read payments (every seller).
 * Only PAID, LIVE sales are announced, whatever the payment method: the announcement is queued by `queueSalePush` in the transaction that books the sale,
 * and `sweep` sends it. Nothing a push service answers is ever shown or stored beyond "delivered", "gone" or "failed".
 */
export type PushOwner = { realm: 'merchant'; userId: string; accountId: string } | { realm: 'staff'; staffId: string };

const TTL_SECONDS = 3600; // a sale alert that could not be delivered within the hour is no longer news
const TIMEOUT_MS = 8000;
const BATCH = 20;
const RETRY_MS = 30_000;
const MAX_ATTEMPTS = 5;
const GIVE_UP_MS = 60 * 60_000;
const KEEP_SENT_MS = 24 * 60 * 60_000;
const MAX_FAILURES = 10;
type Outcome = 'ok' | 'gone' | 'fail';
/** At most this many deliveries at once: a seller with many devices must not hold the worker. */
const CONCURRENCY = 6;

interface SubRow {
  id: string;
  realm: 'merchant' | 'staff';
  user_id: string | null;
  account_id: string | null;
  staff_id: string | null;
  endpoint_enc: string;
  keys_enc: string;
  lang: PushLang;
}

const aad = (id: string) => `push:${id}`;
const ownerColumns = (o: PushOwner) =>
  o.realm === 'merchant'
    ? { where: 'realm = ? AND user_id = ?', args: ['merchant', o.userId] as string[] }
    : { where: 'realm = ? AND staff_id = ?', args: ['staff', o.staffId] as string[] };

export class PushService {
  constructor(
    private readonly ctx: Ctx,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private get vapid() {
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = this.ctx.env;
    return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
  }

  get enabled(): boolean {
    return this.vapid !== null;
  }

  config(): PushConfigDto {
    const v = this.vapid;
    return { enabled: v !== null, publicKey: v?.publicKey ?? null };
  }

  /** Registers (or moves) a device. The same address always belongs to ONE person: whoever registers it last. */
  async subscribe(owner: PushOwner, body: PushSubscribeRequest): Promise<'saved' | 'unsupported_endpoint'> {
    if (!isPushEndpoint(body.endpoint)) return 'unsupported_endpoint';
    const { db, env } = this.ctx;
    const hash = sha256(body.endpoint);
    const keys = JSON.stringify(body.keys);
    const cols =
      owner.realm === 'merchant'
        ? { user_id: owner.userId, account_id: owner.accountId, staff_id: null }
        : { user_id: null, account_id: null, staff_id: owner.staffId };
    const now = new Date().toISOString();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await db.tx(async () => {
          const existing = await db.one<{ id: string }>('SELECT id FROM push_subscriptions WHERE endpoint_hash = ? FOR UPDATE', hash);
          if (existing) {
            await db.run(
              `UPDATE push_subscriptions SET realm = ?, user_id = ?, account_id = ?, staff_id = ?, endpoint_enc = ?, keys_enc = ?, lang = ?, failures = 0
                WHERE id = ?`,
              owner.realm,
              cols.user_id,
              cols.account_id,
              cols.staff_id,
              encryptField(env.encryptionKey, body.endpoint, aad(existing.id)),
              encryptField(env.encryptionKey, keys, aad(existing.id)),
              body.lang,
              existing.id,
            );
            return;
          }
          // A new device beyond the limit replaces the oldest ones of the same person.
          const { where, args } = ownerColumns(owner);
          const mine = await db.all<{ id: string }>(
            `SELECT id FROM push_subscriptions WHERE ${where} ORDER BY created_at ASC, id ASC`,
            ...args,
          );
          for (const old of mine.slice(0, Math.max(0, mine.length - (PUSH_MAX_DEVICES - 1))))
            await db.run('DELETE FROM push_subscriptions WHERE id = ?', old.id);
          const id = newId('psh');
          await db.run(
            `INSERT INTO push_subscriptions (id, realm, user_id, account_id, staff_id, endpoint_hash, endpoint_enc, keys_enc, lang, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            id,
            owner.realm,
            cols.user_id,
            cols.account_id,
            cols.staff_id,
            hash,
            encryptField(env.encryptionKey, body.endpoint, aad(id)),
            encryptField(env.encryptionKey, keys, aad(id)),
            body.lang,
            now,
          );
        });
        return 'saved';
      } catch (e) {
        if (!isUniqueViolation(e) || attempt === 1) throw e; // two registrations of the same address at once: the second one finds the first
      }
    }
    return 'saved';
  }

  /** Forgets a device of THIS person (another person's device with the same address is not touched). */
  async unsubscribe(owner: PushOwner, endpoint: string): Promise<void> {
    const { where, args } = ownerColumns(owner);
    await this.ctx.db.run(`DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND ${where}`, sha256(endpoint), ...args);
  }

  async deviceCount(owner: PushOwner): Promise<number> {
    const { where, args } = ownerColumns(owner);
    const r = await this.ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM push_subscriptions WHERE ${where}`, ...args);
    return Number(r?.n ?? 0);
  }

  /** Sends the test message to the devices of this person only. Returns how many accepted it. */
  async sendTest(owner: PushOwner, url: string): Promise<number> {
    const { where, args } = ownerColumns(owner);
    const subs = await this.ctx.db.all<SubRow>(
      `SELECT id, realm, user_id, account_id, staff_id, endpoint_enc, keys_enc, lang FROM push_subscriptions WHERE ${where}`,
      ...args,
    );
    const results = await this.deliver(subs, (s) => testPayload(s.lang, url));
    return results.filter((r) => r === 'ok').length;
  }

  /** One delivery: `ok` = the push service accepted it, `gone` = it says the device no longer exists, `fail` = try again later. A device the service says is gone is forgotten; one that keeps failing is dropped. */
  private async deliverOne(s: SubRow, payload: PushPayload): Promise<Outcome> {
    const v = this.vapid;
    if (!v) return 'fail';
    const { db, env, log } = this.ctx;
    try {
      const endpoint = decryptField(env.encryptionKey, s.endpoint_enc, aad(s.id));
      const keys = JSON.parse(decryptField(env.encryptionKey, s.keys_enc, aad(s.id))) as { p256dh: string; auth: string };
      if (!isPushEndpoint(endpoint)) throw new Error('endpoint not allowed');
      const d = webpush.generateRequestDetails({ endpoint, keys }, JSON.stringify(payload), {
        vapidDetails: { subject: v.subject, publicKey: v.publicKey, privateKey: v.privateKey },
        TTL: TTL_SECONDS,
        urgency: 'high',
        topic: undefined,
      });
      const res = await this.fetchImpl(d.endpoint, {
        method: 'POST',
        headers: Object.fromEntries(Object.entries(d.headers).map(([k, v]) => [k, String(v)])),
        body: new Uint8Array(d.body ?? Buffer.alloc(0)),
        redirect: 'error', // a redirect could point the server somewhere else
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.arrayBuffer().catch(() => undefined); // the answer's words are never used
      if (res.status >= 200 && res.status < 300) {
        await db.run('UPDATE push_subscriptions SET failures = 0, last_ok_at = ? WHERE id = ?', new Date().toISOString(), s.id);
        return 'ok';
      }
      if (res.status === 404 || res.status === 410) {
        await db.run('DELETE FROM push_subscriptions WHERE id = ?', s.id); // the person removed the app or turned it off in the phone
        return 'gone';
      }
      if (res.status === 400 || res.status === 401 || res.status === 403)
        log.warn({ status: res.status }, 'push: the push service refused this server (check the VAPID keys)');
      await this.fail(s.id);
      return 'fail';
    } catch (e) {
      log.warn({ reason: (e as Error)?.name }, 'push: delivery failed');
      await this.fail(s.id).catch(() => undefined);
      return 'fail';
    }
  }

  private async fail(id: string): Promise<void> {
    await this.ctx.db.run('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?', id);
    await this.ctx.db.run('DELETE FROM push_subscriptions WHERE id = ? AND failures >= ?', id, MAX_FAILURES);
  }

  private async deliver(subs: SubRow[], payload: (s: SubRow) => PushPayload): Promise<Outcome[]> {
    const out: Outcome[] = [];
    for (let i = 0; i < subs.length; i += CONCURRENCY)
      out.push(...(await Promise.all(subs.slice(i, i + CONCURRENCY).map((s) => this.deliverOne(s, payload(s))))));
    return out;
  }

  /** The devices that hear about a sale of this account: its people who may read payments, and the staff who may read payments. */
  private async recipients(accountId: string): Promise<SubRow[]> {
    const { db } = this.ctx;
    const COLS = 's.id, s.realm, s.user_id, s.account_id, s.staff_id, s.endpoint_enc, s.keys_enc, s.lang';
    const merchants = await db.all<SubRow & Pick<UserRow, 'team_role' | 'team_permissions' | 'disabled_at'>>(
      `SELECT ${COLS}, u.team_role, u.team_permissions, u.disabled_at
         FROM push_subscriptions s JOIN users u ON u.id = s.user_id
        WHERE s.realm = 'merchant' AND s.account_id = ? AND u.account_id = s.account_id`,
      accountId,
    );
    const staff = await db.all<SubRow & { role: string; permissions: string; disabled_at: string | null; reset_pending_at: string | null }>(
      `SELECT ${COLS}, st.role, st.permissions, st.disabled_at, st.reset_pending_at
         FROM push_subscriptions s JOIN staff_users st ON st.id = s.staff_id
        WHERE s.realm = 'staff'`,
    );
    return [
      ...merchants.filter((m) => !m.disabled_at && permissionsOfUser(m).includes('payments:read')),
      ...staff.filter((m) => !m.disabled_at && !m.reset_pending_at && staffPermissions(m as never).includes('payments:read')),
    ];
  }

  /** Sends the sales that are due. Safe to run on several servers at once: a sale is claimed with one conditional update before it is sent. */
  async sweep(now: Date = new Date()): Promise<number> {
    if (!this.enabled) return 0;
    const { db } = this.ctx;
    const nowIso = now.toISOString();
    const due = await db.all<{
      payment_id: string;
      account_id: string;
      currency: string;
      amount: number | string;
      attempts: number;
      delivered: string;
      created_at: string;
    }>(
      'SELECT payment_id, account_id, currency, amount, attempts, delivered, created_at FROM push_outbox WHERE sent_at IS NULL AND next_at <= ? ORDER BY created_at ASC LIMIT ?',
      nowIso,
      BATCH,
    );
    let done = 0;
    for (const row of due) {
      const claim = await db.run(
        'UPDATE push_outbox SET attempts = attempts + 1, next_at = ? WHERE payment_id = ? AND sent_at IS NULL AND next_at <= ?',
        new Date(now.getTime() + RETRY_MS).toISOString(),
        row.payment_id,
        nowIso,
      );
      if (claim.changes !== 1) continue;
      const tooOld = now.getTime() - Date.parse(row.created_at) > GIVE_UP_MS;
      let already: string[] = [];
      try {
        const parsed: unknown = JSON.parse(row.delivered);
        already = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        already = [];
      }
      // A retry only goes to the devices that have not accepted it yet: a phone is never told the same sale twice.
      const subs = tooOld ? [] : (await this.recipients(row.account_id)).filter((s) => !already.includes(s.id));
      const results = await this.deliver(subs, (s) =>
        salePayload({
          lang: s.lang,
          amount: Number(row.amount),
          currency: row.currency,
          paymentId: row.payment_id,
          url: s.realm === 'staff' ? '/admin/payments' : '/payments',
        }),
      );
      const delivered = [...already, ...subs.filter((_, i) => results[i] === 'ok').map((s) => s.id)];
      if (delivered.length !== already.length)
        await db.run('UPDATE push_outbox SET delivered = ? WHERE payment_id = ?', JSON.stringify(delivered), row.payment_id);
      // Finished when nothing is left to retry (everyone accepted it or is gone), or it was tried enough / waited too long.
      if (results.every((r) => r !== 'fail') || row.attempts + 1 >= MAX_ATTEMPTS || tooOld) {
        await db.run('UPDATE push_outbox SET sent_at = ? WHERE payment_id = ?', nowIso, row.payment_id);
        done += 1;
      }
    }
    await db.run('DELETE FROM push_outbox WHERE sent_at IS NOT NULL AND sent_at < ?', new Date(now.getTime() - KEEP_SENT_MS).toISOString());
    return done;
  }
}

/**
 * Called inside the transaction that books a paid sale: the sale is announced if and only if it was booked, once (the primary key is the sale).
 * Live sales only: a test payment is not a sale. A queue entry costs nothing when nobody turned the notification on.
 */
export async function queueSalePush(
  ctx: Pick<Ctx, 'db'>,
  sale: { id: string; accountId: string; mode: 'test' | 'live'; currency: string; amount: number },
): Promise<void> {
  if (sale.mode !== 'live' || !(sale.amount > 0)) return;
  const now = new Date().toISOString();
  await ctx.db.run(
    `INSERT INTO push_outbox (payment_id, account_id, currency, amount, created_at, next_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (payment_id) DO NOTHING`,
    sale.id,
    sale.accountId,
    sale.currency,
    sale.amount,
    now,
    now,
  );
}
