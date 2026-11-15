import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type AuditService, chainHash, truncateIp } from '../src/lib/audit.js';
import { runAuditVerification } from '../src/lib/audit-verifier.js';
import type { Ctx } from '../src/lib/context.js';
import { makeStaff } from './admin-helpers.js';
import { mailsTo, makeApp, tamper, type TestCtx } from './helpers.js';

/**
 * The audit trail (ADR-0023): an HMAC chain under a key the database never sees, a trigger that makes the database refuse a row that does not continue
 * it, chunked verification with a checkpoint, and a scheduled job that raises the alarm. Closes AUDIT-DB-04.
 */
let t: TestCtx;
let audit: AuditService;
beforeAll(async () => {
  t = await makeApp();
  audit = t.app.ctx.audit;
});
afterAll(async () => {
  await t.app.close();
});

const NOW = () => new Date().toISOString();
const rows = () =>
  t.admin.all<{
    id: number;
    ts: string;
    account_id: string | null;
    user_id: string | null;
    type: string;
    ip: string | null;
    user_agent: string | null;
    meta: string | null;
    prev_hash: string;
    hash: string;
    chain_v: number;
    kid: string | null;
  }>('SELECT * FROM audit_log ORDER BY id');
const head = async () =>
  (await t.admin.one<{ hash: string; chain_v: number }>('SELECT hash, chain_v FROM audit_log ORDER BY id DESC LIMIT 1')) ?? {
    hash: 'genesis',
    chain_v: 0,
  };
const insertRaw = (
  r: { type: string; prev: string; hash: string; v: number; kid: string | null; meta?: string },
  db: TestCtx['db'] = t.db,
) =>
  db.run(
    'INSERT INTO audit_log (ts, type, meta, prev_hash, hash, chain_v, kid) VALUES (?,?,?,?,?,?,?)',
    NOW(),
    r.type,
    r.meta ?? null,
    r.prev,
    r.hash,
    r.v,
    r.kid,
  );
const spyCtx = () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { ctx: { ...t.app.ctx, log } as Ctx, log };
};

describe('addresses are truncated before they are stored', () => {
  it('keeps the /24 of an IPv4 address and the /48 of an IPv6 one, and nothing for what is not an address', () => {
    expect(truncateIp('203.0.113.77')).toBe('203.0.113.0');
    expect(truncateIp('::ffff:198.51.100.9')).toBe('198.51.100.0');
    expect(truncateIp('2001:db8:abcd:12:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:abcd::');
    expect(truncateIp('2001:db8::1')).toBe('2001:db8::');
    expect(truncateIp('::1')).toBe('::');
    expect(truncateIp('')).toBeNull();
    expect(truncateIp(null)).toBeNull();
    expect(truncateIp('not an ip')).toBeNull();
  });

  it('stores the truncated address (and the chain covers that form), never the full one', async () => {
    await audit.record('h1.ip_probe', { ip: '203.0.113.77', userAgent: 'probe' });
    await audit.record('h1.ip_probe6', { ip: '2001:db8:abcd:12:aaaa:bbbb:cccc:dddd' });
    const stored = (await rows()).filter((r) => r.type.startsWith('h1.ip_probe'));
    expect(stored.map((r) => r.ip)).toEqual(['203.0.113.0', '2001:db8:abcd::']);
    expect((await audit.verifyChain()).ok).toBe(true);
  });
});

describe('the chain is keyed', () => {
  it('writes version 2 rows with the key id; the hash is an HMAC, not the sha256 anybody could compute', async () => {
    await audit.record('h1.keyed', { accountId: 'acct_x' }, { a: 1 });
    const r = (await rows()).at(-1)!;
    expect(r).toMatchObject({ chain_v: 2, kid: t.env.encryptionKey.activeKid, type: 'h1.keyed' });
    const unkeyed = createHash('sha256')
      .update([r.prev_hash, r.ts, r.account_id ?? '', r.user_id ?? '', r.type, r.ip ?? '', r.user_agent ?? '', r.meta ?? ''].join('|'))
      .digest('hex');
    expect(r.hash).not.toBe(unkeyed);
    expect(r.hash).toBe(chainHash(t.env.encryptionKey, 2, r.kid, r.prev_hash, r));
    expect(chainHash(t.env.encryptionKey, 2, 'unknown-key', r.prev_hash, r)).toBeNull();
    expect(chainHash(t.env.encryptionKey, 7, r.kid, r.prev_hash, r)).toBeNull();
  });

  it('refuses, for every role, a row that does not continue the chain', async () => {
    const h = await head();
    for (const db of [t.db, t.admin])
      await expect(insertRaw({ type: 'forged', prev: 'f'.repeat(64), hash: 'a'.repeat(64), v: 2, kid: 'k1' }, db)).rejects.toMatchObject({
        code: '23514',
      });
    expect((await head()).hash).toBe(h.hash);
  });

  it('refuses a row with the old unkeyed algorithm once keyed rows exist (the version cannot go back): an attacker with INSERT cannot forge one (AUDIT-DB-04)', async () => {
    await audit.record('h1.before_forgery');
    const h = await head();
    const ts = NOW();
    const forgedHash = createHash('sha256')
      .update([h.hash, ts, '', '', 'admin.kyc.approved', '', '', '{"staffId":"stf_forged"}'].join('|'))
      .digest('hex');
    await expect(
      insertRaw({ type: 'admin.kyc.approved', prev: h.hash, hash: forgedHash, v: 1, kid: null, meta: '{"staffId":"stf_forged"}' }),
    ).rejects.toMatchObject({
      code: '23514',
      message: expect.stringContaining('version'),
    });
  });

  it('detects a row that continues the chain but carries a hash nobody can compute without the key', async () => {
    await audit.record('h1.before_keyless');
    const h = await head();
    await insertRaw({ type: 'admin.kyc.approved', prev: h.hash, hash: 'b'.repeat(64), v: 2, kid: t.env.encryptionKey.activeKid }, t.admin); // even the owner cannot make it verify
    const report = await audit.walk();
    expect(report).toMatchObject({ ok: false, reason: 'hash mismatch' });
    expect((await audit.verifyChain()).ok).toBe(false);
    // put the table back for the tests below: remove the forged row (triggers off: only an operator with the owner role can)
    await tamper(t, "DELETE FROM audit_log WHERE type = 'admin.kyc.approved' AND hash = ?", 'b'.repeat(64));
    expect((await audit.verifyChain()).ok).toBe(true);
  });

  it('detects an edited row and a deleted row at the row where the chain breaks', async () => {
    for (let i = 0; i < 4; i++) await audit.record('h1.walk', {}, { i });
    const all = (await rows()).filter((r) => r.type === 'h1.walk');
    const victim = all[1]!;
    await tamper(t, 'UPDATE audit_log SET meta = \'{"i":99}\' WHERE id = ?', victim.id);
    expect(await audit.verifyChain()).toEqual({ ok: false, brokenAt: victim.id });
    await tamper(t, 'UPDATE audit_log SET meta = ? WHERE id = ?', victim.meta, victim.id);
    expect((await audit.verifyChain()).ok).toBe(true);
    const gone = all[2]!;
    const saved = { ...gone };
    await tamper(t, 'DELETE FROM audit_log WHERE id = ?', gone.id);
    const broken = await audit.verifyChain();
    expect(broken.ok).toBe(false);
    expect(broken.brokenAt).toBe(all[3]!.id); // the row after the hole no longer continues from its predecessor
    await tamper(
      t,
      'INSERT INTO audit_log (id, ts, account_id, user_id, type, ip, user_agent, meta, prev_hash, hash, chain_v, kid) OVERRIDING SYSTEM VALUE VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      saved.id,
      saved.ts,
      saved.account_id,
      saved.user_id,
      saved.type,
      saved.ip,
      saved.user_agent,
      saved.meta,
      saved.prev_hash,
      saved.hash,
      saved.chain_v,
      saved.kid,
    );
    expect((await audit.verifyChain()).ok).toBe(true);
  });

  it('walks in batches: the verdict, the count and the head are the same for any batch size, and a walk can resume after a known row', async () => {
    const full = await audit.walk();
    expect(full.ok).toBe(true);
    for (const batch of [1, 2, 7, 1000]) {
      const r = await audit.walk(undefined, { batch });
      expect([r.ok, r.checked, r.lastId, r.lastHash], `batch ${batch}`).toEqual([true, full.checked, full.lastId, full.lastHash]);
    }
    const all = await rows();
    const mid = all[Math.floor(all.length / 2)]!;
    const rest = await audit.walk({ id: mid.id, hash: mid.hash, version: mid.chain_v }, { batch: 5 });
    expect(rest).toMatchObject({ ok: true, checked: all.length - all.indexOf(mid) - 1, lastId: full.lastId });
    // resuming from a wrong hash finds the break at once
    expect(await audit.walk({ id: mid.id, hash: 'c'.repeat(64), version: mid.chain_v })).toMatchObject({ ok: false });
  });

  it('keeps verifying a trail whose first rows are the old unkeyed ones (written before this release)', async () => {
    const fresh = await makeApp();
    try {
      let prev = 'genesis';
      for (let i = 0; i < 3; i++) {
        const row = { ts: NOW(), account_id: null, user_id: null, type: `legacy.${i}`, ip: null, user_agent: null, meta: null };
        const hash = chainHash(fresh.env.encryptionKey, 1, null, prev, row)!;
        await fresh.admin.run('INSERT INTO audit_log (ts, type, prev_hash, hash) VALUES (?,?,?,?)', row.ts, row.type, prev, hash);
        prev = hash;
      }
      expect((await fresh.app.ctx.audit.walk()).checked).toBeGreaterThanOrEqual(3);
      await fresh.app.ctx.audit.record('after.upgrade');
      expect(await fresh.app.ctx.audit.verifyChain()).toEqual({ ok: true });
      const r = (await fresh.admin.all<{ chain_v: number }>('SELECT chain_v FROM audit_log ORDER BY id')).map((x) => Number(x.chain_v));
      expect(r.slice(-1)).toEqual([2]);
      expect(r.filter((v) => v === 1).length).toBeGreaterThanOrEqual(3);
    } finally {
      await fresh.app.close();
    }
  });
});

describe('the scheduled verification', () => {
  it('walks the trail, records a checkpoint, logs the anchor (id + hash of the head), and the next run only checks what was added', async () => {
    const { ctx, log } = spyCtx();
    const first = await runAuditVerification(ctx);
    expect(first).toMatchObject({ ran: true, full: true, report: { ok: true } });
    const anchor = log.info.mock.calls.find((c) => c[0]?.auditAnchor)?.[0].auditAnchor;
    const h = await head();
    expect(anchor).toMatchObject({ hash: h.hash, full: true });
    const cp = (await t.admin.one<{ last_id: number; last_hash: string; lease_until: string | null }>(
      'SELECT * FROM audit_checkpoints WHERE id = 1',
    ))!;
    expect([Number(cp.last_id), cp.last_hash, cp.lease_until]).toEqual([anchor.id, h.hash, null]);

    for (let i = 0; i < 3; i++) await audit.record('h1.after_checkpoint');
    const second = await runAuditVerification(ctx);
    expect(second).toMatchObject({ ran: true, full: false, report: { ok: true, checked: 3 } });
  });

  it('does a full walk again when the last full one is older than a week (a checkpoint is a speed-up, not an anchor of trust)', async () => {
    await t.admin.run(
      'UPDATE audit_checkpoints SET full_verified_at = ? WHERE id = 1',
      new Date(Date.now() - 8 * 86_400_000).toISOString(),
    );
    const { ctx } = spyCtx();
    expect(await runAuditVerification(ctx)).toMatchObject({ ran: true, full: true });
    expect(await runAuditVerification(ctx, { full: true })).toMatchObject({ full: true });
  });

  it('lets only one instance run at a time (a lease that expires on its own)', async () => {
    await t.admin.run('UPDATE audit_checkpoints SET lease_until = ? WHERE id = 1', new Date(Date.now() + 60_000).toISOString());
    const { ctx } = spyCtx();
    expect(await runAuditVerification(ctx)).toEqual({ ran: false, full: false, report: null });
    await t.admin.run('UPDATE audit_checkpoints SET lease_until = ? WHERE id = 1', new Date(Date.now() - 1000).toISOString());
    expect((await runAuditVerification(ctx)).ran).toBe(true);
    const racing = await Promise.all([runAuditVerification(ctx), runAuditVerification(ctx), runAuditVerification(ctx)]);
    expect(racing.filter((r) => r.ran).length).toBeGreaterThanOrEqual(1);
    expect(
      (await t.admin.one<{ lease_until: string | null }>('SELECT lease_until FROM audit_checkpoints WHERE id = 1'))!.lease_until,
    ).toBeNull();
  });

  it('raises the alarm on a broken chain: an error in the log, an audit event, and an e-mail to every active administrator (never to a disabled one)', async () => {
    const admin = await makeStaff(t, 'admin');
    const reviewer = await makeStaff(t, 'reviewer');
    const gone = await makeStaff(t, 'admin');
    await t.admin.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', NOW(), gone.id);
    for (let i = 0; i < 3; i++) await audit.record('h1.to_break');
    const victim = (await rows()).filter((r) => r.type === 'h1.to_break')[1]!;
    await tamper(t, "UPDATE audit_log SET type = 'tampered' WHERE id = ?", victim.id);
    const { ctx, log } = spyCtx();
    const out = await runAuditVerification(ctx, { full: true });
    expect(out.report).toMatchObject({ ok: false, brokenAt: victim.id });
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ auditBroken: expect.objectContaining({ id: victim.id }) }),
      expect.stringContaining('INTEGRITY'),
    );
    await vi.waitFor(async () => expect((await mailsTo(t, admin.email)).length).toBe(1));
    expect((await mailsTo(t, admin.email))[0]!.subject).toContain('audit trail');
    expect(await mailsTo(t, reviewer.email)).toHaveLength(0);
    expect(await mailsTo(t, gone.email)).toHaveLength(0);
    expect((await rows()).some((r) => r.type === 'audit.chain_broken')).toBe(true);
    // the failed run does not move the checkpoint past the break
    const cp = (await t.admin.one<{ last_id: number }>('SELECT last_id FROM audit_checkpoints WHERE id = 1'))!;
    expect(Number(cp.last_id)).toBeLessThan(victim.id);
    await tamper(t, "UPDATE audit_log SET type = 'h1.to_break' WHERE id = ?", victim.id);
  });
});
