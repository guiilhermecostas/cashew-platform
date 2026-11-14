import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FALLBACK_FEE_RATES } from '@cashew/shared';
import { migrations } from '../src/db/migrations/index.js';
import { ALL_APP_GRANTS } from '../src/db/migrations/grants.js';
import { makeApp, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const m0003 = migrations.find((m) => m.id === '0003_fee_rules')!;
const defaults = () =>
  t.db.all<{ id: string; currency: string; percent_bps: number; fixed_amount: string; updated_by: string }>(
    'SELECT id, currency, percent_bps, fixed_amount, updated_by FROM fee_rules WHERE account_id IS NULL ORDER BY currency',
  );

describe('migration 0003_fee_rules', () => {
  it('is registered after 0002 and the schema is current', () => {
    expect(migrations.map((m) => m.id).slice(0, 3)).toEqual(['0001_init', '0002_admin_console', '0003_fee_rules']);
  });

  it('seeds the platform defaults with exactly the old constants (nothing changes the moment it runs)', async () => {
    expect((await defaults()).map((d) => [d.id, d.currency, Number(d.percent_bps), Number(d.fixed_amount), d.updated_by])).toEqual([
      ['fee_default_eur', 'EUR', FALLBACK_FEE_RATES.EUR.percentBps, FALLBACK_FEE_RATES.EUR.fixedAmount, 'system'],
      ['fee_default_usd', 'USD', FALLBACK_FEE_RATES.USD.percentBps, FALLBACK_FEE_RATES.USD.fixedAmount, 'system'],
    ]);
  });

  it('is idempotent, and running it again never overwrites a default that staff edited', async () => {
    await t.admin.run("UPDATE fee_rules SET percent_bps = 333, fixed_amount = 44 WHERE id = 'fee_default_usd'");
    try {
      await t.admin.script(m0003.sql);
      await t.admin.script(m0003.sql);
      const usd = (await defaults()).find((d) => d.currency === 'USD')!;
      expect([Number(usd.percent_bps), Number(usd.fixed_amount)]).toEqual([333, 44]);
      expect(await defaults()).toHaveLength(2);
    } finally {
      await t.admin.run("UPDATE fee_rules SET percent_bps = 290, fixed_amount = 30 WHERE id = 'fee_default_usd'");
    }
  });

  it('adds the snapshot columns to payments; old rows read as "no frozen rate", single payment', async () => {
    const cols = await t.admin.all<{ column_name: string; is_nullable: string; column_default: string | null }>(
      "SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'payments' AND column_name IN ('installments','fee_percent_bps','fee_fixed')",
    );
    const by = Object.fromEntries(cols.map((c) => [c.column_name, c]));
    expect(by.installments).toMatchObject({ is_nullable: 'NO' });
    expect(by.installments!.column_default).toBe('1');
    expect(by.fee_percent_bps!.is_nullable).toBe('YES');
    expect(by.fee_fixed!.is_nullable).toBe('YES');
    // a row written the old way (no snapshot columns) is valid
    const u = await signedUp(t);
    await t.db.run(
      "INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, created_at) VALUES ('pay_old_row_000000000001', ?, 'test', 10000, 'USD', 320, 9680, 'succeeded', 'card', ?)",
      u.session.account.id,
      new Date().toISOString(),
    );
    expect(
      await t.db.one('SELECT installments, fee_percent_bps, fee_fixed FROM payments WHERE id = ?', 'pay_old_row_000000000001'),
    ).toEqual({
      installments: 1,
      fee_percent_bps: null,
      fee_fixed: null,
    });
  });

  it('Row Level Security is on, the application role has exactly its grants, the Data API roles have nothing', async () => {
    expect((await t.admin.one<{ r: boolean }>("SELECT relrowsecurity AS r FROM pg_class WHERE relname = 'fee_rules'"))!.r).toBe(true);
    const privs = (
      await t.admin.all<{ privilege_type: string }>(
        "SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'fee_rules' AND grantee = 'cashew_app'",
      )
    )
      .map((r) => r.privilege_type)
      .sort();
    expect(privs).toEqual(ALL_APP_GRANTS.fee_rules!.split(', ').sort());
    const others = await t.admin.all(
      "SELECT 1 FROM information_schema.role_table_grants WHERE table_name = 'fee_rules' AND grantee IN ('anon','authenticated','service_role','PUBLIC')",
    );
    expect(others).toHaveLength(0);
  });
});
