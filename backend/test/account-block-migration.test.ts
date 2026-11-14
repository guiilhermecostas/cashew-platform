import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrations } from '../src/db/migrations/index.js';
import { makeApp, signedUp, type TestCtx } from './helpers.js';

/** Migration 0004_account_block (ADR-0016). */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const m0004 = () => migrations.find((m) => m.id === '0004_account_block')!;
const columns = async () =>
  (
    await t.admin.all<{ column_name: string; is_nullable: string; data_type: string }>(
      "SELECT column_name, is_nullable, data_type FROM information_schema.columns WHERE table_name = 'accounts' AND column_name IN ('blocked_at','blocked_by','block_reason') ORDER BY column_name",
    )
  ).map((c) => [c.column_name, c.is_nullable, c.data_type]);

describe('migration 0004_account_block', () => {
  it('is registered after the earlier ones and is idempotent (every statement can run twice)', async () => {
    const ids = migrations.map((m) => m.id);
    expect(ids.indexOf('0004_account_block')).toBeGreaterThan(ids.indexOf('0002_admin_console'));
    expect(ids.indexOf('0004_account_block')).toBe(ids.length - 1 - ids.slice(ids.indexOf('0004_account_block') + 1).length);
    await t.admin.script(m0004().sql);
    await t.admin.script(m0004().sql);
  });

  it('adds three nullable text columns: an account is active by default', async () => {
    expect(await columns()).toEqual([
      ['block_reason', 'YES', 'text'],
      ['blocked_at', 'YES', 'text'],
      ['blocked_by', 'YES', 'text'],
    ]);
    const u = await signedUp(t);
    const row = await t.db.one<{ blocked_at: string | null; blocked_by: string | null; block_reason: string | null }>(
      'SELECT blocked_at, blocked_by, block_reason FROM accounts WHERE id = ?',
      u.session.account.id,
    );
    expect(row).toEqual({ blocked_at: null, blocked_by: null, block_reason: null });
  });

  it('keeps the three columns together: a block has a time and an author, an active account has none (the database refuses anything else)', async () => {
    const u = await signedUp(t);
    const id = u.session.account.id as string;
    const now = new Date().toISOString();
    // a time without an author, or an author without a time, is refused (the application role, as in production)
    await expect(t.db.run('UPDATE accounts SET blocked_at = ? WHERE id = ?', now, id)).rejects.toMatchObject({ code: '23514' });
    await expect(t.db.run('UPDATE accounts SET blocked_by = ? WHERE id = ?', 'stf_x', id)).rejects.toMatchObject({ code: '23514' });
    await expect(t.db.run('UPDATE accounts SET block_reason = ? WHERE id = ?', 'why', id)).rejects.toMatchObject({ code: '23514' });
    // the two consistent shapes are accepted
    await t.db.run('UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?', now, 'stf_x', 'why', id);
    await t.db.run('UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?', now, 'stf_x', null, id);
    await t.db.run('UPDATE accounts SET blocked_at = NULL, blocked_by = NULL, block_reason = NULL WHERE id = ?', id);
  });

  it('has a partial index for the blocked accounts only, and no new table (so no new grant or policy to forget)', async () => {
    const idx = await t.admin.one<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_accounts_blocked'");
    expect(idx?.indexdef).toMatch(/WHERE \(?blocked_at IS NOT NULL\)?/);
    expect(m0004().sql).not.toMatch(/CREATE TABLE/i);
  });
});
