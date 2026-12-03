import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, TRON_WALLET, addApprovedWallet, makeApp, payoutReadyUser, type TestCtx } from './helpers.js';
import { insertPayoutAccount } from '../src/modules/payout-accounts/accounts.js';
import { makeStaff, staffLogin, stepUp, type TestStaff } from './admin-helpers.js';

/** Showing the full address of an approved wallet in the console, for the person who sends the money by hand: who may, the code, the record, and where it never is. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const ADDRESS = TRON_WALLET.address as string;
const as = async (role: 'reviewer' | 'support' | 'admin', stepped = true) => {
  const staff: TestStaff = await makeStaff(t, role);
  const { c } = await staffLogin(t, staff);
  if (stepped) await stepUp(t, c, staff);
  return { staff, c };
};
const merchantWithWallet = async () => {
  const u = await payoutReadyUser(t);
  const accountId = u.session.account.id as string;
  await addApprovedWallet(t, accountId);
  const bank = await t.db.one<{ id: string; status: string }>(
    'SELECT id, status FROM bank_accounts WHERE account_id = ? ORDER BY created_at DESC LIMIT 1',
    accountId,
  );
  return { ...u, accountId, bankId: bank!.id };
};
const reveal = (c: Awaited<ReturnType<typeof as>>['c'], id: string) => c.post(`/api/admin/payout-accounts/${id}/address`, {});

describe('showing the address of an approved wallet', () => {
  it('a member with payouts:process and a fresh code gets the address, and it is the one the merchant saved', async () => {
    const m = await merchantWithWallet();
    const { c } = await as('reviewer');
    const r = await reveal(c, m.bankId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ network: 'tron', address: ADDRESS });
    expect(r.headers['cache-control']).toContain('no-store');
  });

  it('is recorded with who and which wallet, never the address; and it is an action, not a link (GET does not exist)', async () => {
    const m = await merchantWithWallet();
    const { staff, c } = await as('reviewer');
    await reveal(c, m.bankId);
    const rows = await t.db.all<{ meta: string; account_id: string }>(
      "SELECT meta, account_id FROM audit_log WHERE type = 'admin.payout_account.address_revealed' ORDER BY id DESC LIMIT 1",
    );
    expect(rows[0]!.account_id).toBe(m.accountId);
    expect(JSON.parse(rows[0]!.meta)).toMatchObject({ staffId: staff.id, bankAccountId: m.bankId, kind: 'wallet', network: 'tron' });
    expect(rows[0]!.meta).not.toContain(ADDRESS);
    expect((await c.get(`/api/admin/payout-accounts/${m.bankId}/address`)).status).toBe(404);
  });

  it('needs the extra authenticator code: refused once the five minutes are over, and nothing is returned', async () => {
    const m = await merchantWithWallet();
    const staff = await makeStaff(t, 'reviewer');
    const { c } = await staffLogin(t, staff);
    expect((await reveal(c, m.bankId)).status).toBe(200); // the code entered at sign-in counts
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    const r = await reveal(c, m.bankId);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('recent_auth_required');
    expect(JSON.stringify(r.body)).not.toContain(ADDRESS);
  });

  it('support (read only) cannot: forbidden before anything is looked up; signed out is 401; a merchant session is no staff session', async () => {
    const m = await merchantWithWallet();
    const support = await as('support');
    const r = await reveal(support.c, m.bankId);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('forbidden');
    expect(JSON.stringify(r.body)).not.toContain(ADDRESS);
    expect((await reveal(new Client(t.app) as never, m.bankId)).status).toBe(401);
    expect((await reveal(m.c as never, m.bankId)).status).toBe(401);
  });

  it('only an APPROVED wallet: one in review or rejected has nothing to send to (409); a made-up or malformed id is a 404', async () => {
    const u = await payoutReadyUser(t);
    const accountId = u.session.account.id as string;
    const pending = await insertPayoutAccount(t.app.ctx, {
      accountId,
      body: { ...TRON_WALLET, address: 'T' + 'B'.repeat(33) } as never,
      status: 'in_review',
    });
    const { c } = await as('reviewer');
    expect((await reveal(c, pending.id)).status).toBe(409);
    await t.db.run("UPDATE bank_accounts SET status = 'rejected' WHERE id = ?", pending.id);
    expect((await reveal(c, pending.id)).status).toBe(409);
    expect((await reveal(c, 'bank_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
    expect((await reveal(c, 'not-an-id')).status).toBe(404);
  });

  it('a removed wallet cannot be shown', async () => {
    const m = await merchantWithWallet();
    await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE id = ?', new Date().toISOString(), m.bankId);
    const { c } = await as('reviewer');
    expect((await reveal(c, m.bankId)).status).toBe(404);
  });

  it('the lists still show only the masked label: the merchant page, the queue and the wallets endpoint never carry the address', async () => {
    const m = await merchantWithWallet();
    const { c } = await as('admin');
    await reveal(c, m.bankId); // even after it was shown once
    const detail = await c.get(`/api/admin/merchants/${m.accountId}`);
    const queue = await c.get('/api/admin/payout-accounts?status=approved');
    for (const r of [detail, queue]) {
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(ADDRESS);
    }
    expect(detail.body.payoutAccounts[0].label).toMatch(/…|\.\.\./);
  });
});
