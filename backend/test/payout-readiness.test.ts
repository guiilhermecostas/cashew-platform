import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PayoutReadinessSchema } from '@cashew/shared';
import { EUR_BANK, USD_BANK, addLedger, approveKyc, makeApp, reauth, Client, signedUp, verifyEmail, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

type BankKind = 'none' | 'USD' | 'EUR';
interface Combo {
  kyc: boolean;
  mfa: boolean;
  bank: BankKind;
}
const COMBOS: Combo[] = [true, false].flatMap((kyc) =>
  [true, false].flatMap((mfa) => (['none', 'USD', 'EUR'] as const).map((bank) => ({ kyc, mfa, bank }))),
);

/** A user in exactly the requested state. Bank accounts are added BEFORE approval (the onboarding wizard path: no step-up needed). */
async function userIn({ kyc, mfa, bank }: Combo) {
  const u = await signedUp(t);
  const accountId = u.session.account.id as string;
  if (bank !== 'none') expect((await u.c.post('/api/kyc/bank-accounts', bank === 'USD' ? USD_BANK : EUR_BANK)).status).toBe(201);
  if (kyc) {
    await verifyEmail(t, u.email);
    await approveKyc(t, accountId);
  }
  if (mfa) await t.db.run('UPDATE users SET mfa_enabled_at = ? WHERE email = ?', new Date().toISOString(), u.email);
  return { ...u, accountId };
}
const readiness = (c: Client, mode: string, currency: string) => c.get(`/api/payouts/readiness?mode=${mode}&currency=${currency}`);

describe('GET /api/payouts/readiness: every mode x kyc x mfa x bank x currency', () => {
  it('reports exactly what a payout needs, per requirement', async () => {
    for (const combo of COMBOS) {
      const u = await userIn(combo);
      for (const currency of ['USD', 'EUR'] as const) {
        const label = JSON.stringify({ ...combo, currency });

        // TEST mode: nothing applies, whatever the account looks like.
        const test = await readiness(u.c, 'test', currency);
        expect(test.status, label).toBe(200);
        expect(PayoutReadinessSchema.parse(test.body), label).toEqual({
          mode: 'test',
          currency,
          canPayout: true,
          requirements: [
            { id: 'identity', required: false, met: true },
            { id: 'two_step', required: false, met: true },
            { id: 'bank_account', required: false, met: true },
          ],
          bankAccount: null,
        });

        // LIVE mode.
        const hasBank = combo.bank === currency;
        const live = await readiness(u.c, 'live', currency);
        expect(live.status, label).toBe(200);
        const body = PayoutReadinessSchema.parse(live.body);
        expect(body.mode).toBe('live');
        expect(body.currency).toBe(currency);
        expect(body.requirements, label).toEqual([
          { id: 'identity', required: true, met: combo.kyc },
          { id: 'two_step', required: true, met: combo.mfa },
          { id: 'bank_account', required: true, met: hasBank && combo.kyc }, // wizard accounts are approved together with the business
        ]);
        expect(body.canPayout, label).toBe(combo.kyc && combo.mfa && hasBank);
        if (hasBank) {
          expect(body.bankAccount, label).toEqual({
            id: expect.stringMatching(/^bank_/),
            label: currency === 'USD' ? 'Account •••• 6789' : 'IBAN •••• 3000',
            status: combo.kyc ? 'approved' : 'in_review',
            rejectionReason: null,
          });
        } else expect(body.bankAccount, label).toBeNull();
      }
    }
  });

  it('is advisory: POST /api/payouts enforces every rule on its own, in the documented order, whatever readiness said', async () => {
    for (const combo of COMBOS) {
      const u = await userIn(combo);
      await addLedger(t, u.accountId, 'live', 'USD', 500_000);
      const label = JSON.stringify(combo);
      const before = await readiness(u.c, 'live', 'USD');
      await reauth(u.c);
      const post = await u.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 10_000 });
      if (!combo.kyc) {
        expect(post.status, label).toBe(403);
        expect(post.body.error.code, label).toBe('live_mode_unavailable');
      } else if (!combo.mfa) {
        expect(post.status, label).toBe(403);
        expect(post.body.error.code, label).toBe('forbidden');
      } else if (combo.bank !== 'USD') {
        expect(post.status, label).toBe(409);
        expect(post.body.error.code, label).toBe('conflict');
        expect(post.body.error.message).toMatch(/USD payout account/);
      } else {
        expect(post.status, label).toBe(201);
        expect(post.body.destination).toBe('Account •••• 6789');
      }
      // The verdict of the advisory endpoint and the authority agree.
      expect(before.body.canPayout, label).toBe(post.status === 201);
    }
  });

  it('a stale "ready" answer does not help: once a requirement lapses, POST refuses', async () => {
    const u = await userIn({ kyc: true, mfa: true, bank: 'USD' });
    await addLedger(t, u.accountId, 'live', 'USD', 500_000);
    expect((await readiness(u.c, 'live', 'USD')).body.canPayout).toBe(true);
    await t.db.run('UPDATE users SET mfa_enabled_at = NULL WHERE email = ?', u.email);
    await reauth(u.c);
    expect((await u.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 10_000 })).body.error.code).toBe('forbidden');
    await t.db.run('UPDATE users SET mfa_enabled_at = ? WHERE email = ?', new Date().toISOString(), u.email);
    await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE account_id = ?', new Date().toISOString(), u.accountId);
    expect((await u.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 10_000 })).status).toBe(409);
    expect((await readiness(u.c, 'live', 'USD')).body.requirements[2]).toMatchObject({ id: 'bank_account', met: false });
  });

  it('ignores removed accounts and reports the account status', async () => {
    const u = await userIn({ kyc: false, mfa: true, bank: 'USD' });
    const first = (await readiness(u.c, 'live', 'USD')).body.bankAccount;
    expect(first).toMatchObject({ label: 'Account •••• 6789', status: 'in_review' });
    await u.c.del(`/api/kyc/bank-accounts/${first.id}`);
    expect((await readiness(u.c, 'live', 'USD')).body.bankAccount).toBeNull();
    const again = await u.c.post('/api/kyc/bank-accounts', { ...USD_BANK, accountNumber: '000111222333' });
    expect((await readiness(u.c, 'live', 'USD')).body.bankAccount).toMatchObject({
      id: again.body.bankAccounts[0].id,
      label: 'Account •••• 2333',
    });
  });

  it('never exposes account numbers: only the masked label', async () => {
    const u = await userIn({ kyc: true, mfa: true, bank: 'USD' });
    const raw = JSON.stringify((await readiness(u.c, 'live', 'USD')).body);
    expect(raw).not.toContain(USD_BANK.accountNumber);
    expect(raw).not.toContain(USD_BANK.routingNumber);
    expect(raw).not.toContain(USD_BANK.accountHolder);
  });

  it('requires a session, is no-store, and rejects anything but exactly { mode, currency }', async () => {
    expect((await readiness(new Client(t.app), 'live', 'USD')).status).toBe(401);

    const anon = (await signedUp(t)).c;
    const ok = await readiness(anon, 'live', 'USD');
    expect(ok.headers['cache-control']).toMatch(/no-store/);

    for (const q of [
      'mode=live', // currency is required
      'mode=live&currency=GBP',
      'mode=sandbox&currency=USD',
      'mode=live&currency=USD&extra=1',
      'mode=live&currency=USD&accountId=acct_other',
      'mode=live&currency[]=USD',
      'currency=',
    ]) {
      const r = await anon.get(`/api/payouts/readiness?${q}`);
      expect(r.status, q).toBe(400);
      expect(r.body.error.code, q).toBe('validation_error');
    }
    // mode defaults to test, like the other reads
    expect((await anon.get('/api/payouts/readiness?currency=EUR')).body).toMatchObject({ mode: 'test', canPayout: true });
  });

  it('has no side effects: no payout, no ledger entry, no audit record', async () => {
    const u = await userIn({ kyc: true, mfa: true, bank: 'USD' });
    const count = async (sql: string) => (await t.db.one<{ n: number }>(sql, u.accountId))!.n;
    const snap = async () => [
      await count('SELECT COUNT(*) AS n FROM payouts WHERE account_id = ?'),
      await count('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ?'),
      await count('SELECT COUNT(*) AS n FROM audit_log WHERE account_id = ?'),
    ];
    const before = await snap();
    for (let i = 0; i < 3; i++) await readiness(u.c, 'live', 'USD');
    expect(await snap()).toEqual(before);
  });
});

describe('GET /api/payouts/readiness rate limit', () => {
  it('120 requests per minute per IP, with the standard envelope', async () => {
    const dev = await makeApp({ NODE_ENV: 'development', LOG_LEVEL: 'silent' });
    try {
      const u = await signedUp(dev);
      for (let i = 0; i < 120; i++) expect((await readiness(u.c, 'test', 'USD')).status).toBe(200);
      const over = await readiness(u.c, 'test', 'USD');
      expect(over.status).toBe(429);
      expect(over.body.error.code).toBe('rate_limited');
    } finally {
      await dev.app.close();
    }
  });
});
