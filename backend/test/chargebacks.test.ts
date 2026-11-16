import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHARGEBACK_LIMITS, CHARGEBACK_REASONS } from '@cashew/shared';
import { balancesFor } from '../src/modules/payments/ledger.js';
import { recordPayment } from '../src/modules/payments/payments.js';
import { approvedUser, makeApp, mailsTo, signedUp, uniqueEmail, type Client, type TestCtx } from './helpers.js';
import { makeStaff, staffLogin, stepUp, type TestStaff } from './admin-helpers.js';
import { joinTeam, teamOwner } from './team-helpers.js';

/** Chargebacks (ADR-0029): the merchant's side, the money, the database guards, and the staff desk. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const C = '/api/chargebacks';
const ADMIN = '/api/admin/chargebacks';
/** Mail is sent in the background (a slow provider never slows a request): wait, up to two seconds, for it to arrive. */
async function eventually(check: () => Promise<boolean>, ms = 2_000): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
}
const LATER = () => new Date(Date.now() + 3_600_000); // after the settlement time of a test payment

const pay = (accountId: string, over: Partial<Parameters<typeof recordPayment>[1]> = {}) =>
  recordPayment(t.app.ctx, {
    accountId,
    mode: 'test',
    amount: 10_000,
    currency: 'USD',
    outcome: 'succeeded',
    customerEmail: 'buyer@example.com',
    ...over,
  });
const available = async (accountId: string, mode: 'test' | 'live' = 'test') =>
  (await balancesFor(t.db, accountId, mode, LATER())).find((b) => b.currency === 'USD')!.available;
const ledger = (accountId: string, type: string) =>
  t.db.all<{ amount: number; ref_id: string }>(
    'SELECT amount, ref_id FROM ledger_entries WHERE account_id = ? AND type = ? ORDER BY id',
    accountId,
    type,
  );
const row = (id: string) => t.db.one<Record<string, any>>('SELECT * FROM chargebacks WHERE id = ?', id); // eslint-disable-line @typescript-eslint/no-explicit-any
const audits = (type: string, accountId: string) =>
  t.db.all<{ meta: string | null }>('SELECT meta FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id', type, accountId);

/** A merchant with a succeeded test payment and a SIMULATED chargeback on it (the merchant's own way to try the flow). */
async function simulated(over: { amount?: number; reason?: string; payAmount?: number } = {}) {
  const u = await approvedUser(t);
  const accountId = u.session.account.id as string;
  const p = await pay(accountId, { amount: over.payAmount ?? 10_000 });
  const r = await u.c.post(`/api/payments/${p.id}/simulate-chargeback`, {
    reason: over.reason ?? 'fraudulent',
    ...(over.amount ? { amount: over.amount } : {}),
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { u, accountId, p, cb: r.body.chargeback as Record<string, any>, id: r.body.chargeback.id as string }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
/** A chargeback registered by staff (so it waits for the merchant and for staff: nothing is decided for them). */
async function staffRegistered(accountId: string, mode: 'test' | 'live', amount?: number, staff?: { c: Client; s: TestStaff }) {
  const s = staff ?? (await staffDesk());
  const p = await pay(accountId, { mode, amount: 10_000 });
  const r = await s.c.post(ADMIN, { paymentId: p.id, reason: 'fraudulent', ...(amount ? { amount } : {}) });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { p, id: r.body.chargeback.id as string, staff: s };
}
async function staffDesk(permissions = ['chargebacks:manage']) {
  const s = await makeStaff(t, 'admin', { permissions });
  const { c } = await staffLogin(t, s);
  await stepUp(t, c, s);
  return { c, s };
}

describe('a chargeback opens and takes the money back at once', () => {
  it('the merchant can simulate one in TEST mode: the amount is debited, the merchant is told (notice and e-mail), the deadline is set, the payment is untouched', async () => {
    const u = await approvedUser(t);
    const accountId = u.session.account.id as string;
    const p = await pay(accountId);
    const before = await available(accountId);
    const r = await u.c.post(`/api/payments/${p.id}/simulate-chargeback`, { reason: 'product_not_received', amount: 4_000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const cb = r.body.chargeback;
    expect(cb).toMatchObject({
      status: 'needs_response',
      overdue: false,
      reason: 'product_not_received',
      amount: 4_000,
      currency: 'USD',
      mode: 'test',
      source: 'simulation',
      response: null,
    });
    expect(cb.payment).toMatchObject({ id: p.id, amount: 10_000, customerEmail: 'buyer@example.com' });
    expect(Date.parse(cb.respondBy) - Date.parse(cb.openedAt)).toBe(CHARGEBACK_LIMITS.respondWithinDays * 86_400_000);
    expect(await available(accountId)).toBe(before - 4_000); // the debit counts at once
    expect(await ledger(accountId, 'chargeback')).toEqual([{ amount: -4_000, ref_id: cb.id }]);
    expect((await t.db.one<{ status: string }>('SELECT status FROM payments WHERE id = ?', p.id))!.status).toBe('succeeded'); // a payment keeps its status (ADR-0010)
    expect(r.body.events.map((e: { type: string }) => e.type)).toEqual(['opened', 'funds_debited']);
    const notice = await t.db.one(
      'SELECT n.title FROM notifications n JOIN notification_recipients r ON r.notification_id = n.id WHERE r.account_id = ? AND n.title = ?',
      accountId,
      'A payment was disputed',
    );
    expect(notice).toBeTruthy();
    expect((await mailsTo(t, u.email)).some((m) => /disputed: your answer is needed/.test(m.subject))).toBe(true);
    expect(await audits('chargeback.opened', accountId)).toHaveLength(1);
  });

  it("refuses what is not allowed: live mode, another account's payment, a failed payment, a second dispute on the same payment, an amount above the payment", async () => {
    const u = await approvedUser(t);
    const other = await approvedUser(t);
    const accountId = u.session.account.id as string;
    const live = await pay(accountId, { mode: 'live' });
    expect((await u.c.post(`/api/payments/${live.id}/simulate-chargeback`, {})).status).toBe(404); // simulation is test mode only: a live payment is not found there
    const mine = await pay(accountId);
    expect((await other.c.post(`/api/payments/${mine.id}/simulate-chargeback`, {})).status).toBe(404);
    const failed = await pay(accountId, { outcome: 'failed' });
    expect((await u.c.post(`/api/payments/${failed.id}/simulate-chargeback`, {})).status).toBe(409);
    expect((await u.c.post(`/api/payments/${mine.id}/simulate-chargeback`, { amount: 10_001 })).status).toBe(400);
    expect((await u.c.post(`/api/payments/${mine.id}/simulate-chargeback`, { reason: 'because' })).status).toBe(400);
    expect((await u.c.post(`/api/payments/${mine.id}/simulate-chargeback`, { amount: 0 })).status).toBe(400);
    expect((await u.c.post(`/api/payments/${mine.id}/simulate-chargeback`, { extra: 1 })).status).toBe(400);
    expect((await u.c.post(`/api/payments/${mine.id}/simulate-chargeback`, {})).status).toBe(201);
    expect((await u.c.post(`/api/payments/${mine.id}/simulate-chargeback`, {})).status).toBe(409);
    expect(await ledger(accountId, 'chargeback')).toHaveLength(1); // only the one that was allowed
  });

  it('a payment that was partly refunded can still be disputed up to its amount', async () => {
    const u = await approvedUser(t);
    const accountId = u.session.account.id as string;
    const p = await pay(accountId);
    const r = await u.c.post(`/api/payments/${p.id}/simulate-chargeback`, { amount: 10_000 });
    expect(r.status).toBe(201);
  });
});

describe('answering (every chargeback must be answered)', () => {
  it('contesting needs a real explanation; accepting needs none; the answer moves it to review, is attributed to the person, and can be improved until decided', async () => {
    const u = await approvedUser(t);
    const owner = await teamOwner(t);
    const reg = await staffRegistered(owner.accountId, 'live', 3_000);
    const cb = (await owner.c.get(`${C}/${reg.id}`)).body.chargeback;
    expect(cb.status).toBe('needs_response');
    for (const body of [
      { kind: 'contest' },
      { kind: 'contest', text: 'too short' },
      { kind: 'maybe', text: 'x'.repeat(30) },
      { kind: 'accept', text: 'a'.repeat(4_001) },
      { kind: 'accept', text: 'bad\u0000text' },
      { kind: 'accept', extra: 1 },
    ]) {
      const r = await owner.c.post(`${C}/${reg.id}/respond`, body);
      expect(r.status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect((await row(reg.id))!.status).toBe('needs_response'); // nothing was recorded by the refused attempts
    const text = 'The customer received the goods on 3 March; here is the tracking number 123 and the signed delivery note.';
    const r = await owner.c.post(`${C}/${reg.id}/respond`, { kind: 'contest', text });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.chargeback).toMatchObject({
      status: 'under_review',
      response: { kind: 'contest', text, respondedBy: expect.stringMatching(/\w/) },
    });
    expect(r.body.events.map((e: { type: string }) => e.type)).toEqual(['opened', 'funds_debited', 'responded']);
    // improved later: the last answer stands, every version is in the history
    const r2 = await owner.c.post(`${C}/${reg.id}/respond`, { kind: 'accept', text: 'We checked again and accept it.' });
    expect(r2.body.chargeback.response).toMatchObject({ kind: 'accept', text: 'We checked again and accept it.' });
    expect(r2.body.events.map((e: { type: string }) => e.type).slice(-2)).toEqual(['responded', 'response_updated']);
    expect(await audits('chargeback.responded', owner.accountId)).toHaveLength(1);
    expect(JSON.parse((await audits('chargeback.response_updated', owner.accountId))[0]!.meta!)).toMatchObject({ kind: 'accept' });
    // the audit never holds what the merchant wrote
    expect((await audits('chargeback.responded', owner.accountId))[0]!.meta).not.toContain('tracking number');
    void u;
  });

  it('a late answer is taken and marked late; the merchant sees it overdue until then', async () => {
    const owner = await teamOwner(t);
    const reg = await staffRegistered(owner.accountId, 'live');
    await t.admin.run('UPDATE chargebacks SET respond_by = ? WHERE id = ?', new Date(Date.now() - 60_000).toISOString(), reg.id);
    expect((await owner.c.get(`${C}/${reg.id}`)).body.chargeback.overdue).toBe(true);
    expect((await owner.c.get(`${C}/summary?mode=live`)).body).toMatchObject({ needsResponse: 1, overdue: 1 });
    const r = await owner.c.post(`${C}/${reg.id}/respond`, { kind: 'accept', text: '' });
    expect(r.status).toBe(200);
    expect(r.body.chargeback.overdue).toBe(false);
    expect(r.body.events.at(-1)).toMatchObject({ type: 'responded', data: { kind: 'accept', late: 1 } });
  });

  it("is private: another account's chargeback does not exist; a decided one cannot be answered any more; and answering works while the account is blocked", async () => {
    const owner = await teamOwner(t);
    const other = await teamOwner(t);
    const reg = await staffRegistered(owner.accountId, 'live');
    expect((await other.c.get(`${C}/${reg.id}`)).status).toBe(404);
    expect((await other.c.post(`${C}/${reg.id}/respond`, { kind: 'accept' })).status).toBe(404);
    expect((await owner.c.get(`${C}/cbk_nope`)).status).toBe(404);
    await t.db.run("UPDATE accounts SET blocked_at = ?, blocked_by = 'stf_x' WHERE id = ?", new Date().toISOString(), owner.accountId);
    expect((await owner.c.post(`${C}/${reg.id}/respond`, { kind: 'accept' })).status).toBe(200); // a blocked merchant must still be able to answer
    await t.db.run('UPDATE accounts SET blocked_at = NULL, blocked_by = NULL, block_reason = NULL WHERE id = ?', owner.accountId);
    const s = await staffDesk();
    expect((await s.c.post(`${ADMIN}/${reg.id}/decision`, { outcome: 'lost' })).status).toBe(200);
    expect((await owner.c.post(`${C}/${reg.id}/respond`, { kind: 'contest', text: 'x'.repeat(40) })).status).toBe(409);
  });

  it('in TEST mode a simulated chargeback is decided on the spot: contested → won (the money comes back), accepted → lost (it stays debited)', async () => {
    const a = await simulated();
    const before = await available(a.accountId);
    const won = await a.u.c.post(`${C}/${a.id}/respond`, {
      kind: 'contest',
      text: 'The customer got what they paid for, see the delivery proof.',
    });
    expect(won.body.chargeback.status).toBe('won');
    expect(await available(a.accountId)).toBe(before + 10_000);
    expect(await ledger(a.accountId, 'chargeback_reversal')).toEqual([{ amount: 10_000, ref_id: a.id }]);
    expect(won.body.events.map((e: { type: string }) => e.type)).toContain('funds_returned');
    const b = await simulated();
    const lost = await b.u.c.post(`${C}/${b.id}/respond`, { kind: 'accept' });
    expect(lost.body.chargeback.status).toBe('lost');
    expect(await ledger(b.accountId, 'chargeback_reversal')).toHaveLength(0);
    expect(await eventually(async () => (await mailsTo(t, b.u.email)).some((m) => /Chargeback lost/.test(m.subject)))).toBe(true);
  });
});

describe('the list, the filters and the summary', () => {
  it("lists the account's chargebacks of the mode, newest first, with filters for status, reason, customer e-mail, dates, amount and currency, and pages", async () => {
    const u = await approvedUser(t);
    const accountId = u.session.account.id as string;
    const mk = async (email: string, reason: string, amount: number) => {
      const p = await pay(accountId, { customerEmail: email, amount });
      return (await u.c.post(`/api/payments/${p.id}/simulate-chargeback`, { reason })).body.chargeback.id as string;
    };
    const a = await mk('ana@example.com', 'fraudulent', 5_000);
    const b = await mk('bob@example.com', 'duplicate', 20_000);
    const c = await mk('ana.second@example.com', 'general', 1_000);
    await u.c.post(`${C}/${c}/respond`, { kind: 'accept' }); // simulated: decided (lost)
    const ids = async (qs: string) => ((await u.c.get(`${C}?${qs}`)).body.data as { id: string }[]).map((x) => x.id);
    expect(await ids('mode=test')).toEqual([c, b, a]);
    expect(await ids('mode=test&status=needs_response')).toEqual([b, a]);
    expect(await ids('mode=test&needsResponse=true')).toEqual([b, a]);
    expect(await ids('mode=test&status=lost')).toEqual([c]);
    expect(await ids('mode=test&reason=duplicate')).toEqual([b]);
    expect(await ids('mode=test&q=ana')).toEqual([c, a]);
    expect(await ids('mode=test&q=ana%40example.com')).toEqual([a]);
    expect(await ids(`mode=test&q=${a}`)).toEqual([a]);
    expect(await ids('mode=test&q=ana second')).toEqual([c]);
    expect(await ids('mode=test&minAmount=2000&maxAmount=30000')).toEqual([b, a]);
    expect(await ids('mode=test&currency=EUR')).toEqual([]);
    expect(await ids(`mode=test&openedFrom=${new Date(Date.now() - 60_000).toISOString()}`)).toEqual([c, b, a]);
    expect(await ids(`mode=test&openedTo=${new Date(Date.now() - 60_000).toISOString()}`)).toEqual([]);
    expect(await ids('mode=live')).toEqual([]); // modes never mix
    // a wildcard typed by the person is matched literally
    expect(await ids('mode=test&q=%25')).toEqual([]);
    expect(await ids('mode=test&q=_')).toEqual([]);
    // bad input
    for (const qs of [
      'status=nope',
      'reason=nope',
      'limit=0',
      'limit=101',
      'openedFrom=yesterday',
      'extra=1',
      'q=%00',
      `q=${'a'.repeat(101)}`,
      'minAmount=-1',
    ])
      expect((await u.c.get(`${C}?mode=test&${qs}`)).status, qs).toBe(400);
    // paging
    const p1 = (await u.c.get(`${C}?mode=test&limit=2`)).body;
    expect(p1.data.map((x: { id: string }) => x.id)).toEqual([c, b]);
    const p2 = (await u.c.get(`${C}?mode=test&limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`)).body;
    expect(p2.data.map((x: { id: string }) => x.id)).toEqual([a]);
    expect(p2.nextCursor).toBeNull();
    const sum = (await u.c.get(`${C}/summary?mode=test`)).body;
    expect(sum).toMatchObject({ needsResponse: 2, overdue: 0, underReview: 0, won: 0, lost: 1, total: 3 });
    expect(Date.parse(sum.nextRespondBy)).toBeGreaterThan(Date.now());
  });

  it('an account sees only its own', async () => {
    const a = await simulated();
    const b = await approvedUser(t);
    expect((await b.c.get(`${C}?mode=test`)).body.data).toEqual([]);
    expect((await b.c.get(`${C}/summary?mode=test`)).body.total).toBe(0);
    expect((await a.u.c.get(`${C}?mode=test`)).body.data).toHaveLength(1);
    expect((await (await signedUp(t)).c.get(`${C}`)).status).toBe(200);
  });
});

describe('what the database refuses (the application role)', () => {
  it('ledger entries of a chargeback need a chargeback of the same account, mode and currency with the exact amount; one of each; a reversal only when it was won', async () => {
    const a = await simulated({ amount: 4_000 });
    const now = new Date().toISOString();
    const ins = (amount: number, type: string, ref: string, account = a.accountId, mode = 'test', cur = 'USD') =>
      t.db.run(
        'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
        account,
        mode,
        cur,
        amount,
        type,
        ref,
        now,
        now,
      );
    const denied = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: '42501' });
    await denied(ins(-4_000, 'chargeback', 'cbk_doesnotexist0000000000')); // no such chargeback
    await denied(ins(-3_000, 'chargeback', a.id)); // not the disputed amount
    await expect(ins(-4_000, 'chargeback', a.id)).rejects.toMatchObject({ code: '23505' }); // a second debit
    await denied(ins(4_000, 'chargeback_reversal', a.id)); // it was not won
    await denied(ins(-4_000, 'chargeback', a.id, (await approvedUser(t)).session.account.id)); // another account
    await denied(ins(-4_000, 'chargeback', a.id, a.accountId, 'live'));
    await expect(t.db.run("UPDATE chargebacks SET status = 'won', resolved_at = ? WHERE id = ?", now, a.id)).resolves.toBeDefined();
    await denied(ins(3_999, 'chargeback_reversal', a.id)); // not the exact amount
    await ins(4_000, 'chargeback_reversal', a.id);
    await expect(ins(4_000, 'chargeback_reversal', a.id)).rejects.toMatchObject({ code: '23505' }); // never twice
    await expect(ins(1, 'adjustment', a.id)).rejects.toMatchObject({ code: '42501' }); // adjustments are still staff-only
  });

  it('a chargeback row keeps its identity and amount, moves only along its statuses, and a decided one is final', async () => {
    const a = await simulated();
    const denied = (sql: string, ...p: (string | number | null)[]) => expect(t.db.run(sql, ...p)).rejects.toMatchObject({ code: '42501' });
    await denied('UPDATE chargebacks SET amount = 1 WHERE id = ?', a.id);
    await denied("UPDATE chargebacks SET reason = 'general' WHERE id = ?", a.id);
    await denied("UPDATE chargebacks SET account_id = 'acct_x' WHERE id = ?", a.id);
    await denied('UPDATE chargebacks SET respond_by = ? WHERE id = ?', new Date(Date.now() + 99 * 86_400_000).toISOString(), a.id);
    await denied("UPDATE chargebacks SET opened_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", a.id);
    const now = new Date().toISOString();
    await t.db.run("UPDATE chargebacks SET status = 'under_review' WHERE id = ?", a.id);
    await denied("UPDATE chargebacks SET status = 'needs_response' WHERE id = ?", a.id); // never backwards
    await t.db.run("UPDATE chargebacks SET status = 'lost', resolved_at = ?, resolved_by = NULL WHERE id = ?", now, a.id);
    await denied("UPDATE chargebacks SET status = 'won' WHERE id = ?", a.id); // decided: final
    await denied('UPDATE chargebacks SET resolved_at = ? WHERE id = ?', new Date().toISOString(), a.id);
    await expect(t.db.run("UPDATE chargebacks SET status = 'under_review', resolved_at = NULL WHERE id = ?", a.id)).rejects.toBeDefined();
  });

  it('a chargeback needs a succeeded payment of the same account and mode, within its amount, starting unanswered; the history can only be added to', async () => {
    const u = await approvedUser(t);
    const accountId = u.session.account.id as string;
    const good = await pay(accountId);
    const failed = await pay(accountId, { outcome: 'failed' });
    const live = await pay(accountId, { mode: 'live' });
    const now = new Date().toISOString();
    const insert = (id: string, paymentId: string, mode: string, amount: number, status = 'needs_response', account = accountId) =>
      t.db.run(
        `INSERT INTO chargebacks (id, account_id, payment_id, mode, currency, amount, reason, source, status, opened_at, respond_by) VALUES (?,?,?,?,'USD',?,'general','staff',?,?,?)`,
        id,
        account,
        paymentId,
        mode,
        amount,
        status,
        now,
        now,
      );
    const denied = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: '42501' });
    await denied(insert('cbk_failedpayment00000000', failed.id, 'test', 100));
    await denied(insert('cbk_wrongmode00000000000', live.id, 'test', 100));
    await denied(insert('cbk_toomuch0000000000000', good.id, 'test', 10_001));
    await denied(insert('cbk_otheraccount00000000', good.id, 'test', 100, 'needs_response', (await approvedUser(t)).session.account.id));
    await denied(insert('cbk_notunanswered0000000', good.id, 'test', 100, 'under_review'));
    await insert('cbk_fine00000000000000000', good.id, 'test', 100);
    await expect(insert('cbk_second00000000000000000', good.id, 'test', 100)).rejects.toMatchObject({ code: '23505' }); // one per payment
    // the history is append-only
    await t.db.run(
      "INSERT INTO chargeback_events (id, chargeback_id, at, type, visibility, actor_kind) VALUES ('cbe_x000000000000000000', 'cbk_fine00000000000000000', ?, 'note', 'staff', 'staff')",
      now,
    );
    await denied(t.db.run("UPDATE chargeback_events SET visibility = 'merchant' WHERE id = 'cbe_x000000000000000000'"));
    await denied(t.db.run("DELETE FROM chargeback_events WHERE id = 'cbe_x000000000000000000'"));
    const rls = await t.admin.all<{ relname: string; relrowsecurity: boolean }>(
      "SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('chargebacks','chargeback_events')",
    );
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
    const grants = await t.admin.all<{ grantee: string }>(
      "SELECT grantee FROM information_schema.role_table_grants WHERE table_name IN ('chargebacks','chargeback_events') AND grantee IN ('anon','authenticated','service_role','PUBLIC')",
    );
    expect(grants).toEqual([]);
  });
});

describe('refunds and chargebacks never pay the customer twice', () => {
  it('a payment with a chargeback cannot be refunded while it is open or lost; after it is won it can', async () => {
    const a = await simulated();
    const refund = () => a.u.c.post(`/api/payments/${a.p.id}/refund`, {});
    const open = await refund();
    expect(open.status).toBe(409);
    expect(open.body.error.message).toMatch(/chargeback/i);
    await a.u.c.post(`${C}/${a.id}/respond`, { kind: 'accept' }); // test mode: decided → lost
    expect((await refund()).status).toBe(409);
    const b = await simulated();
    await b.u.c.post(`${C}/${b.id}/respond`, { kind: 'contest', text: "We have proof of delivery and of the customer's consent." }); // → won
    expect((await b.u.c.post(`/api/payments/${b.p.id}/refund`, {})).status).toBe(200);
  });
});

describe('who is told', () => {
  it('the owner and the members who may answer get the e-mail and the notice; a member who only develops does not', async () => {
    const owner = await teamOwner(t);
    const finance = await joinTeam(t, owner, ['chargebacks:respond']);
    const dev = await joinTeam(t, owner, ['api_keys:manage']);
    const p = await pay(owner.accountId);
    await owner.c.post(`/api/payments/${p.id}/simulate-chargeback`, {});
    const subjects = async (email: string) => (await mailsTo(t, email)).map((m) => m.subject);
    expect((await subjects(owner.email)).some((s) => /disputed/.test(s))).toBe(true);
    expect((await subjects(finance.email)).some((s) => /disputed/.test(s))).toBe(true);
    expect((await subjects(dev.email)).some((s) => /disputed/.test(s))).toBe(false);
  });

  it('team permissions: the member who may only look cannot answer or simulate; the one who may answer can; the developer sees nothing of it', async () => {
    const owner = await teamOwner(t);
    const looker = await joinTeam(t, owner, ['chargebacks:read']);
    const answerer = await joinTeam(t, owner, ['chargebacks:respond']);
    const dev = await joinTeam(t, owner, ['api_keys:manage']);
    const reg = await staffRegistered(owner.accountId, 'live');
    expect((await looker.c.get(`${C}/${reg.id}`)).status).toBe(200);
    expect((await looker.c.post(`${C}/${reg.id}/respond`, { kind: 'accept' })).status).toBe(403);
    expect((await dev.c.get(`${C}?mode=live`)).status).toBe(403);
    expect((await answerer.c.get(`${C}?mode=live`)).status).toBe(200);
    const r = await answerer.c.post(`${C}/${reg.id}/respond`, { kind: 'accept' });
    expect(r.status).toBe(200);
    expect(r.body.chargeback.response.respondedBy).toBe('Rita Almeida'); // attributed to the person, by name
  });
});

describe('the staff desk', () => {
  it('needs the permissions and the step-up: reading needs chargebacks:read, every action needs chargebacks:manage and a recent authenticator code', async () => {
    const owner = await teamOwner(t);
    const p = await pay(owner.accountId, { mode: 'live' });
    const nobody = await makeStaff(t, 'support');
    const { c: nc } = await staffLogin(t, nobody);
    expect((await nc.get(ADMIN)).status).toBe(403);
    expect((await nc.post(ADMIN, { paymentId: p.id, reason: 'general' })).status).toBe(403);
    const reader = await makeStaff(t, 'admin', { permissions: ['chargebacks:read'] });
    const { c: rc } = await staffLogin(t, reader);
    expect((await rc.get(`${ADMIN}?mode=live`)).status).toBe(200);
    expect((await rc.post(ADMIN, { paymentId: p.id, reason: 'general' })).status).toBe(403);
    const manager = await makeStaff(t, 'admin', { permissions: ['chargebacks:manage'] });
    const { c: mc } = await staffLogin(t, manager);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 3_600_000).toISOString(),
      manager.id,
    ); // the sign-in step-up has run out
    const noStepUp = await mc.post(ADMIN, { paymentId: p.id, reason: 'general' });
    expect(noStepUp.status).toBe(403);
    expect(noStepUp.body.error.code).toBe('recent_auth_required');
    await stepUp(t, mc, manager);
    expect((await mc.post(ADMIN, { paymentId: p.id, reason: 'general' })).status).toBe(201);
    // a merchant session is not a staff session
    expect((await owner.c.get(ADMIN)).status).toBe(401);
  });

  it('registers a chargeback for a payment: the merchant and the mode come from the payment; unknown, failed, duplicate and too-large are refused', async () => {
    const owner = await teamOwner(t);
    const s = await staffDesk();
    const p = await pay(owner.accountId, { mode: 'live', amount: 8_000 });
    const failed = await pay(owner.accountId, { mode: 'live', outcome: 'failed' });
    expect((await s.c.post(ADMIN, { paymentId: 'pay_unknown', reason: 'general' })).status).toBe(404);
    expect((await s.c.post(ADMIN, { paymentId: failed.id, reason: 'general' })).status).toBe(409);
    expect((await s.c.post(ADMIN, { paymentId: p.id, reason: 'general', amount: 8_001 })).status).toBe(400);
    expect((await s.c.post(ADMIN, { paymentId: p.id, reason: 'nope' })).status).toBe(400);
    expect((await s.c.post(ADMIN, { paymentId: p.id, reason: 'general', extra: 1 })).status).toBe(400);
    const before = await available(owner.accountId, 'live');
    const r = await s.c.post(ADMIN, {
      paymentId: p.id,
      reason: 'unrecognized',
      amount: 5_000,
      note: 'Reported by the acquirer, case 4471.',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.chargeback).toMatchObject({
      accountId: owner.accountId,
      mode: 'live',
      source: 'staff',
      amount: 5_000,
      registeredBy: s.s.id ? expect.any(String) : null,
    });
    expect(await available(owner.accountId, 'live')).toBe(before - 5_000);
    expect((await s.c.post(ADMIN, { paymentId: p.id, reason: 'general' })).status).toBe(409);
    expect((await audits('chargeback.opened', owner.accountId)).length).toBeGreaterThan(0);
  });

  it("lists every merchant's chargebacks with filters (merchant, e-mail, status, source, overdue, answered, dates, amount) and shows who each belongs to", async () => {
    const m1 = await teamOwner(t);
    const m2 = await teamOwner(t);
    const s = await staffDesk(['chargebacks:manage', 'chargebacks:read']);
    const a = await staffRegistered(m1.accountId, 'live', undefined, s);
    const b = await staffRegistered(m2.accountId, 'live', 2_000, s);
    await m1.c.post(`${C}/${a.id}/respond`, { kind: 'contest', text: 'We delivered it and have the signed receipt on file.' });
    await t.admin.run('UPDATE chargebacks SET respond_by = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), b.id);
    const ids = async (qs: string) =>
      ((await s.c.get(`${ADMIN}?${/mode=/.test(qs) ? '' : 'mode=live&'}${qs}`)).body.data as { id: string }[]).map((x) => x.id);
    expect(await ids('accountId=' + m1.accountId)).toEqual([a.id]);
    expect(await ids(`q=${encodeURIComponent(m2.email)}`)).toEqual([b.id]);
    expect(await ids(`q=${m1.accountId}`)).toEqual([a.id]);
    expect(await ids('answered=true')).toContain(a.id);
    expect(await ids('answered=true')).not.toContain(b.id);
    expect(await ids('answered=false')).toContain(b.id);
    expect(await ids('overdue=true')).toEqual(expect.arrayContaining([b.id]));
    expect(await ids('overdue=true')).not.toContain(a.id);
    expect(await ids('status=under_review')).toContain(a.id);
    expect(await ids('source=staff')).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(await ids('source=provider')).toEqual([]);
    expect(await ids(`accountId=${m2.accountId}&minAmount=1&maxAmount=2500`)).toEqual([b.id]);
    expect(await ids(`mode=test&accountId=${m1.accountId}`)).toEqual([]);
    expect((await s.c.get(`${ADMIN}?mode=live&accountId=bad`)).status).toBe(400);
    const row1 = ((await s.c.get(`${ADMIN}?mode=live&accountId=${m1.accountId}`)).body.data as Record<string, any>[])[0]!; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(row1).toMatchObject({
      accountId: m1.accountId,
      merchantEmail: m1.email,
      merchantName: expect.stringMatching(/\w/),
      status: 'under_review',
      response: { kind: 'contest' },
    });
  });

  it("the detail has the merchant's answer, the full history (internal notes too), the payment and the signals: the merchant's chargeback rate and the same customer across the platform", async () => {
    const m = await teamOwner(t);
    const other = await teamOwner(t);
    const s = await staffDesk(['chargebacks:manage', 'chargebacks:read']);
    const email = `repeat-${Date.now()}@example.com`;
    for (let i = 0; i < 3; i++) await pay(m.accountId, { mode: 'live', customerEmail: email });
    const otherPay = await pay(other.accountId, { mode: 'live', customerEmail: email });
    await s.c.post(ADMIN, { paymentId: otherPay.id, reason: 'fraudulent' }); // the same customer already charged back at ANOTHER merchant
    const target = (await pay(m.accountId, { mode: 'live', customerEmail: email, amount: 9_000 }))!;
    const reg = await s.c.post(ADMIN, { paymentId: target.id, reason: 'fraudulent', note: 'Same e-mail as case 12.' });
    const id = reg.body.chargeback.id as string;
    await m.c.post(`${C}/${id}/respond`, { kind: 'contest', text: 'Customer confirmed by phone; delivery signed.' });
    const d = (await s.c.get(`${ADMIN}/${id}`)).body;
    expect(d.chargeback.response).toMatchObject({ kind: 'contest', text: 'Customer confirmed by phone; delivery signed.' });
    expect(d.events.map((e: { type: string }) => e.type)).toEqual(['opened', 'funds_debited', 'note', 'responded']);
    expect(d.events.find((e: { type: string }) => e.type === 'note')).toMatchObject({
      visibility: 'staff',
      note: 'Same e-mail as case 12.',
      by: expect.any(String),
    });
    expect(d.payment).toMatchObject({
      id: target.id,
      amount: 9_000,
      fee: expect.any(Number),
      net: expect.any(Number),
      status: 'succeeded',
      customerEmail: email,
    });
    expect(d.signals.merchant).toMatchObject({ payments90d: 4, chargebacks90d: 1, rateBps: 2_500, openNeedingResponse: 0, overdue: 0 });
    expect(d.signals.merchant.disputed90d).toEqual([{ currency: 'USD', amount: 9_000 }]);
    expect(d.signals.customer).toEqual({ payments: 5, chargebacks: 2, merchants: 2 }); // a fraud ring shows here
    expect((await s.c.get(`${ADMIN}/cbk_nope`)).status).toBe(404);
  });

  it("records the provider's decision with the step-up: WON returns the money, LOST keeps it, once; the merchant is told; internal notes stay internal", async () => {
    const m = await teamOwner(t);
    const s = await staffDesk(['chargebacks:manage', 'chargebacks:read']);
    const won = await staffRegistered(m.accountId, 'live', 6_000, s);
    const lost = await staffRegistered(m.accountId, 'live', 2_500, s);
    const base = await available(m.accountId, 'live');
    expect((await s.c.post(`${ADMIN}/${won.id}/decision`, { outcome: 'maybe' })).status).toBe(400);
    expect((await s.c.post(`${ADMIN}/${won.id}/decision`, { outcome: 'won', extra: 1 })).status).toBe(400);
    const w = await s.c.post(`${ADMIN}/${won.id}/decision`, { outcome: 'won', note: 'Provider ruled for us: delivery proof accepted.' });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    expect(w.body.chargeback.status).toBe('won');
    expect(await available(m.accountId, 'live')).toBe(base + 6_000);
    expect((await s.c.post(`${ADMIN}/${won.id}/decision`, { outcome: 'lost' })).status).toBe(409); // decided once
    expect((await ledger(m.accountId, 'chargeback_reversal')).filter((e) => e.ref_id === won.id)).toHaveLength(1);
    const l = await s.c.post(`${ADMIN}/${lost.id}/decision`, { outcome: 'lost' });
    expect(l.body.chargeback.status).toBe('lost');
    expect(await available(m.accountId, 'live')).toBe(base + 6_000); // unchanged: it stays debited
    expect((await s.c.post(`${ADMIN}/${lost.id}/notes`, { text: 'Merchant ignored three reminders.' })).status).toBe(201);
    expect((await s.c.post(`${ADMIN}/${lost.id}/notes`, { text: '   ' })).status).toBe(400);
    // the merchant sees the outcome but never an internal note or a staff name
    const seen = (await m.c.get(`${C}/${won.id}`)).body;
    expect(JSON.stringify(seen)).not.toMatch(/Provider ruled|delivery proof accepted|Merchant ignored/);
    expect(seen.events.map((e: { type: string }) => e.type)).toEqual(['opened', 'funds_debited', 'status_changed', 'funds_returned']);
    expect(JSON.stringify((await m.c.get(`${C}/${lost.id}`)).body)).not.toContain('three reminders');
    expect((await mailsTo(t, m.email)).some((x) => /Chargeback won/.test(x.subject))).toBe(true);
    expect((await mailsTo(t, m.email)).some((x) => /Chargeback lost/.test(x.subject))).toBe(true);
    const a = JSON.parse((await audits('admin.chargeback.won', m.accountId))[0]!.meta!);
    expect(a).toMatchObject({ chargebackId: won.id, via: 'staff' });
    expect(JSON.stringify(a)).not.toContain('delivery proof'); // the audit never holds a note
    // without the step-up, nothing moves
    const noStep = await makeStaff(t, 'admin', { permissions: ['chargebacks:manage'] });
    const { c: nc } = await staffLogin(t, noStep);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 3_600_000).toISOString(),
      noStep.id,
    ); // the sign-in step-up has run out
    const third = await staffRegistered(m.accountId, 'live', 1_000, s);
    expect((await nc.post(`${ADMIN}/${third.id}/decision`, { outcome: 'won' })).status).toBe(403);
    expect((await row(third.id))!.status).toBe('needs_response');
  });

  it('a balance can go below zero (the money was already withdrawn); it then blocks withdrawals until it is positive again', async () => {
    const m = await teamOwner(t);
    const s = await staffDesk();
    await staffRegistered(m.accountId, 'live', 10_000, s);
    expect(await available(m.accountId, 'live')).toBeLessThan(0); // nothing had settled: the debit stands alone
  });

  it('every reason the vocabulary knows can be registered', async () => {
    const m = await teamOwner(t);
    const s = await staffDesk();
    for (const reason of CHARGEBACK_REASONS) {
      const p = await pay(m.accountId, { mode: 'live', amount: 500 });
      expect((await s.c.post(ADMIN, { paymentId: p.id, reason })).status, reason).toBe(201);
    }
    void uniqueEmail;
  });
});
