import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PayoutReadinessSchema } from '@cashew/shared';
import {
  TRON_WALLET,
  addLedger,
  approveKyc,
  enableMfa,
  makeApp,
  reauth,
  Client,
  signedUp,
  verifyEmail,
  withdraw,
  type TestCtx,
} from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

interface Combo {
  kyc: boolean;
  mfa: boolean;
  wallet: boolean;
}
const COMBOS: Combo[] = [true, false].flatMap((kyc) =>
  [true, false].flatMap((mfa) => [true, false].map((wallet) => ({ kyc, mfa, wallet }))),
);

/** A user in exactly the requested state. Wallets are added BEFORE approval (the onboarding wizard path: no step-up needed). */
async function userIn({ kyc, mfa, wallet }: Combo) {
  const u = await signedUp(t);
  const accountId = u.session.account.id as string;
  let walletId: string | null = null;
  if (wallet) {
    const r = await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    expect(r.status).toBe(201);
    walletId = r.body.payoutAccounts[0].id as string;
  }
  await verifyEmail(t, u.email);
  if (kyc) await approveKyc(t, accountId);
  const secret = mfa ? await enableMfa(u.c, u.password) : '';
  return { ...u, accountId, walletId, secret };
}
const readiness = (c: Client, mode: string) => c.get(`/api/payouts/readiness?mode=${mode}`);

describe('GET /api/payouts/readiness: every mode x kyc x mfa x wallet', () => {
  it('reports exactly what a withdrawal needs, per requirement', async () => {
    for (const combo of COMBOS) {
      const u = await userIn(combo);
      const label = JSON.stringify(combo);

      // TEST mode: nothing applies, whatever the account looks like.
      const test = await readiness(u.c, 'test');
      expect(test.status, label).toBe(200);
      expect(PayoutReadinessSchema.parse(test.body), label).toEqual({
        mode: 'test',
        canPayout: true,
        requirements: [
          { id: 'identity', required: false, met: true },
          { id: 'two_step', required: false, met: true },
          { id: 'payout_account', required: false, met: true },
        ],
        payoutAccounts: [],
      });

      // LIVE mode.
      const live = await readiness(u.c, 'live');
      expect(live.status, label).toBe(200);
      const body = PayoutReadinessSchema.parse(live.body);
      expect(body.mode).toBe('live');
      expect(body.requirements, label).toEqual([
        { id: 'identity', required: true, met: combo.kyc },
        { id: 'two_step', required: true, met: combo.mfa },
        { id: 'payout_account', required: true, met: combo.wallet && combo.kyc }, // wizard wallets are approved together with the business
      ]);
      expect(body.canPayout, label).toBe(combo.kyc && combo.mfa && combo.wallet);
      if (combo.wallet) {
        expect(body.payoutAccounts, label).toEqual([
          {
            id: expect.stringMatching(/^bank_/),
            network: 'tron',
            name: 'Main wallet',
            label: 'Tron (TRC20) · TR7NHq…Lj6t',
            status: combo.kyc ? 'approved' : 'in_review',
            rejectionReason: null,
            createdAt: expect.any(String),
          },
        ]);
      } else expect(body.payoutAccounts, label).toEqual([]);
    }
  });

  it('is advisory: POST /api/payouts enforces every rule on its own, in the documented order, whatever readiness said', async () => {
    for (const combo of COMBOS) {
      const u = await userIn(combo);
      await addLedger(t, u.accountId, 'live', 'USD', 500_000);
      const label = JSON.stringify(combo);
      const before = await readiness(u.c, 'live');
      const req = { mode: 'live', currency: 'USD', amount: 10_000, ...(u.walletId ? { payoutAccountId: u.walletId } : {}) };
      let post;
      if (u.secret) post = await withdraw(t, u, req);
      else {
        await reauth(u.c);
        post = await u.c.post('/api/payouts', req);
      }
      if (!combo.kyc) {
        expect(post.status, label).toBe(403);
        expect(post.body.error.code, label).toBe('live_mode_unavailable');
      } else if (!combo.mfa) {
        expect(post.status, label).toBe(403);
        expect(post.body.error.code, label).toBe('forbidden');
      } else if (!combo.wallet) {
        expect(post.status, label).toBe(409);
        expect(post.body.error.code, label).toBe('conflict');
        expect(post.body.error.message).toMatch(/Add a payout wallet/);
      } else {
        expect(post.status, label).toBe(201);
        expect(post.body.destination).toBe('Tron (TRC20) · TR7NHq…Lj6t');
      }
      // The verdict of the advisory endpoint and the authority agree.
      expect(before.body.canPayout, label).toBe(post.status === 201);
    }
  });

  it('a stale "ready" answer does not help: once a requirement lapses, POST refuses', async () => {
    const u = await userIn({ kyc: true, mfa: true, wallet: true });
    await addLedger(t, u.accountId, 'live', 'USD', 500_000);
    const req = { mode: 'live', currency: 'USD', amount: 10_000, payoutAccountId: u.walletId };
    expect((await readiness(u.c, 'live')).body.canPayout).toBe(true);
    await t.db.run('UPDATE users SET mfa_enabled_at = NULL WHERE email = ?', u.email);
    expect((await withdraw(t, u, req)).body.error.code).toBe('forbidden');
    await t.db.run('UPDATE users SET mfa_enabled_at = ? WHERE email = ?', new Date().toISOString(), u.email);
    await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE account_id = ?', new Date().toISOString(), u.accountId);
    expect((await withdraw(t, u, req)).status).toBe(404); // the wallet is gone
    expect((await readiness(u.c, 'live')).body.requirements[2]).toMatchObject({ id: 'payout_account', met: false });
  });

  it('ignores removed wallets and reports the status', async () => {
    const u = await userIn({ kyc: false, mfa: true, wallet: true });
    const first = (await readiness(u.c, 'live')).body.payoutAccounts[0];
    expect(first).toMatchObject({ label: 'Tron (TRC20) · TR7NHq…Lj6t', status: 'in_review' });
    await u.c.del(`/api/kyc/payout-accounts/${first.id}`);
    expect((await readiness(u.c, 'live')).body.payoutAccounts).toEqual([]);
    const again = await u.c.post('/api/kyc/payout-accounts', {
      network: 'ethereum',
      name: 'Treasury',
      address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
    });
    expect((await readiness(u.c, 'live')).body.payoutAccounts).toEqual([
      expect.objectContaining({ id: again.body.payoutAccounts[0].id, network: 'ethereum', label: 'Ethereum (ERC20) · 0xdac1…1ec7' }),
    ]);
  });

  it('never exposes the address: only the masked label', async () => {
    const u = await userIn({ kyc: true, mfa: true, wallet: true });
    const raw = JSON.stringify((await readiness(u.c, 'live')).body);
    expect(raw).not.toContain(TRON_WALLET.address);
  });

  it('requires a session, is no-store, and rejects anything but exactly { mode }', async () => {
    expect((await readiness(new Client(t.app), 'live')).status).toBe(401);

    const anon = (await signedUp(t)).c;
    const ok = await readiness(anon, 'live');
    expect(ok.headers['cache-control']).toMatch(/no-store/);

    for (const q of ['mode=sandbox', 'mode=live&extra=1', 'mode=live&accountId=acct_other', 'mode=live&currency=USD', 'mode[]=live']) {
      const r = await anon.get(`/api/payouts/readiness?${q}`);
      expect(r.status, q).toBe(400);
      expect(r.body.error.code, q).toBe('validation_error');
    }
    // mode defaults to test, like the other reads
    expect((await anon.get('/api/payouts/readiness')).body).toMatchObject({ mode: 'test', canPayout: true });
  });

  it('has no side effects: no payout, no ledger entry, no audit record', async () => {
    const u = await userIn({ kyc: true, mfa: true, wallet: true });
    const count = async (sql: string) => (await t.db.one<{ n: number }>(sql, u.accountId))!.n;
    const snap = async () => [
      await count('SELECT COUNT(*) AS n FROM payouts WHERE account_id = ?'),
      await count('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ?'),
      await count('SELECT COUNT(*) AS n FROM audit_log WHERE account_id = ?'),
    ];
    const before = await snap();
    for (let i = 0; i < 3; i++) await readiness(u.c, 'live');
    expect(await snap()).toEqual(before);
  });
});

describe('GET /api/payouts/terms', () => {
  it("tells the merchant what a withdrawal costs and needs: the platform's terms, or the merchant's own, and nothing else", async () => {
    const u = await userIn({ kyc: true, mfa: true, wallet: true });
    const first = await u.c.get('/api/payouts/terms');
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      feeUsd: 500,
      minUsd: 10_000,
      minEur: 10_000,
      minBrl: 10_000,
      eurUsdRatePpm: null,
      brlUsdRatePpm: null,
      rateUpdatedAt: null,
      maxWithdrawalUsd: 5_000_000,
      maxDailyUsd: 10_000_000,
      walletCooloffHours: 0, // switched off in the test database
      pausedUntil: null,
    });
    await t.db.run('UPDATE accounts SET payout_fee_usd = 250, payout_max_usd = 123456 WHERE id = ?', u.accountId);
    expect((await u.c.get('/api/payouts/terms')).body).toMatchObject({ feeUsd: 250, maxWithdrawalUsd: 123_456 });
    expect((await readiness(new Client(t.app), 'live')).status).toBe(401);
    expect((await new Client(t.app).get('/api/payouts/terms')).status).toBe(401);
  });
});

describe('GET /api/payouts/readiness rate limit', () => {
  it('120 requests per minute per IP, with the standard envelope', async () => {
    const dev = await makeApp({ NODE_ENV: 'development', LOG_LEVEL: 'silent' });
    try {
      const u = await signedUp(dev);
      for (let i = 0; i < 120; i++) expect((await readiness(u.c, 'test')).status).toBe(200);
      const over = await readiness(u.c, 'test');
      expect(over.status).toBe(429);
      expect(over.body.error.code).toBe('rate_limited');
    } finally {
      await dev.app.close();
    }
  });
});
