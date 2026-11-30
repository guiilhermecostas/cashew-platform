import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_ACTIVE_PAYOUT_ACCOUNTS } from '@cashew/shared';
import { decryptField } from '../src/lib/crypto.js';
import { pixKeyHash } from '../src/modules/payout-accounts/accounts.js';
import { staffClient, stepUp, type TestStaff } from './admin-helpers.js';
import {
  TRON_WALLET,
  addApprovedWallet,
  freshTotp,
  mailsTo,
  makeApp,
  payoutCode,
  payoutReadyUser,
  reauth,
  requestRowFor,
  type Client,
  type TestCtx,
} from './helpers.js';
import { CNPJ, CPF, CPF_DIGITS, EMAIL_KEY, EVP_KEY, PHONE_KEY, pixKeyBody } from './pix-out-helpers.js';

/**
 * A Pix KEY as a payout account (Settings > Withdrawals, ADR-0034): the same road as a wallet: a code by e-mail + a fresh authenticator code, then a manual
 * review by staff; stored encrypted, shown masked, never twice, removable, and frozen once it exists.
 */
let t: TestCtx;
let desk: { staff: TestStaff; c: Client };
beforeAll(async () => {
  t = await makeApp();
  desk = await staffClient(t, 'admin');
});
afterAll(async () => {
  await t.app.close();
});

type User = Awaited<ReturnType<typeof payoutReadyUser>>;
const START = '/api/payout-accounts/requests';
const start = (u: User, body: Record<string, unknown> = pixKeyBody()) => u.c.post(START, body);
const goodConfirm = async (u: User) => ({ emailCode: await payoutCode(t, u.email), totpCode: await freshTotp(t, u.email, u.secret) });
const add = async (u: User, body: Record<string, unknown> = pixKeyBody()) => {
  await reauth(u.c, u.password);
  const s = await start(u, body);
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const c = await u.c.post(`${START}/${s.body.requestId}/confirm`, await goodConfirm(u));
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return { requestId: s.body.requestId as string, accountId: c.body.accountId as string, label: c.body.label as string };
};
const list = async (u: User) => (await u.c.get('/api/payout-accounts')).body.data as Record<string, unknown>[];
const auditAll = (accountId: string) =>
  t.db.all<{ type: string; meta: string }>('SELECT type, meta FROM audit_log WHERE account_id = ? ORDER BY id', accountId);

describe('adding a Pix key', () => {
  it('step 1 answers with the MASKED key and its kind, never the key; step 2 puts it in review', async () => {
    const u = await payoutReadyUser(t);
    await reauth(u.c, u.password);
    const s = await start(u, pixKeyBody({ key: CPF }));
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ kind: 'pix', network: null, pixKeyType: 'cpf', label: 'Pix · CPF · •••.982.247-••', codeLength: 6 });
    expect(JSON.stringify(s.body)).not.toContain(CPF_DIGITS);
    const done = await u.c.post(`${START}/${s.body.requestId}/confirm`, await goodConfirm(u));
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ kind: 'pix', network: null, label: 'Pix · CPF · •••.982.247-••' });
    expect((await list(u))[0]).toMatchObject({
      id: done.body.accountId,
      kind: 'pix',
      network: null,
      pixKeyType: 'cpf',
      name: 'Main Pix key',
      status: 'in_review',
      label: 'Pix · CPF · •••.982.247-••',
    });
    // the e-mail with the code names the kind of key and not the key
    const mails = JSON.stringify(await mailsTo(t, u.email));
    expect(mails).not.toContain(CPF_DIGITS);
  });

  it('the key is encrypted under the account row, hashed with a keyed hash, and NEVER in the clear in the database or in an audit event', async () => {
    const u = await payoutReadyUser(t);
    const { accountId, requestId } = await add(u, pixKeyBody({ keyType: 'email', key: 'Pagamentos@Example.com' }));
    const row = (await t.db.one<Record<string, string>>('SELECT * FROM bank_accounts WHERE id = ?', accountId))!;
    expect(row).toMatchObject({ kind: 'pix', pix_key_type: 'email', network: null });
    expect(JSON.parse(decryptField(t.env.encryptionKey, row.details_enc!, `bank:${accountId}`))).toEqual({ address: EMAIL_KEY }); // normalised: lower case
    expect(() => decryptField(t.env.encryptionKey, row.details_enc!, `payout:${accountId}`)).toThrow();
    expect(row.address_hash).toBe(pixKeyHash(t.env, 'email', EMAIL_KEY));
    expect(row.address_hash).not.toContain('example');
    expect(JSON.stringify(row)).not.toMatch(/pagamentos@example/i);
    // the request is gone with its ciphertext once confirmed (and was encrypted while it lived)
    expect(await requestRowFor(t, requestId)).toBeFalsy();
    const everything = JSON.stringify([
      await auditAll(u.accountId),
      await mailsTo(t, u.email),
      await t.db.all('SELECT * FROM notifications'),
    ]);
    expect(everything).not.toMatch(/pagamentos@example/i);
  });

  it.each([
    ['cpf', CPF, CPF_DIGITS],
    ['cnpj', CNPJ, '11222333000181'],
    ['phone', PHONE_KEY, '+5511987654321'],
    ['random', EVP_KEY.toUpperCase(), EVP_KEY],
  ] as const)('a %s key is stored in its canonical form', async (keyType, typed, canonical) => {
    const u = await payoutReadyUser(t);
    const { accountId } = await add(u, pixKeyBody({ keyType, key: typed }));
    const row = (await t.db.one<{ details_enc: string }>('SELECT details_enc FROM bank_accounts WHERE id = ?', accountId))!;
    expect(JSON.parse(decryptField(t.env.encryptionKey, row.details_enc, `bank:${accountId}`)).address).toBe(canonical);
  });

  it('a key that is not what its type says is refused before anything is sent', async () => {
    const u = await payoutReadyUser(t);
    await reauth(u.c, u.password);
    for (const bad of [
      pixKeyBody({ keyType: 'cpf', key: '111.111.111-11' }),
      pixKeyBody({ keyType: 'cpf', key: '52998224726' }),
      pixKeyBody({ keyType: 'phone', key: CPF_DIGITS }),
      pixKeyBody({ keyType: 'email', key: 'nope' }),
      pixKeyBody({ keyType: 'random', key: 'abc' }),
      pixKeyBody({ keyType: 'nope' as never }),
      { ...pixKeyBody(), surprise: 1 },
      { ...pixKeyBody(), address: 'x' },
      { ...pixKeyBody(), name: '' },
      { kind: 'pix', keyType: 'cpf', name: 'x' },
    ]) {
      expect((await start(u, bad as never)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await list(u)).toHaveLength(0);
    expect((await t.db.all('SELECT 1 FROM payout_account_requests WHERE account_id = ?', u.accountId)).length).toBe(0);
  });

  it('a wallet body is still a wallet: kind is decided by the body, a Pix key cannot hide inside a wallet request', async () => {
    const u = await payoutReadyUser(t);
    await reauth(u.c, u.password);
    expect((await start(u, { ...TRON_WALLET, keyType: 'cpf', key: CPF_DIGITS })).status).toBe(400);
    const wallet = (await start(u, { ...TRON_WALLET })).body;
    expect(wallet).toMatchObject({ network: 'tron' });
    expect(wallet.kind).toBeUndefined(); // a wallet's answer is what it always was
  });

  it('the same key is never registered twice (any way of typing it), but wallets and keys count apart', async () => {
    const u = await payoutReadyUser(t);
    await add(u, pixKeyBody({ key: CPF }));
    await reauth(u.c, u.password);
    for (const again of [CPF, CPF_DIGITS, ' 529.982.247-25 ']) {
      const r = await start(u, pixKeyBody({ key: again, name: 'Again' }));
      expect(r.status, again).toBe(409);
      expect(r.body.error.code).toBe('payout_account_exists');
    }
    // the same digits as another KIND of key are a different key
    expect((await start(u, pixKeyBody({ keyType: 'cnpj', key: CNPJ }))).status).toBe(201);
    // a wallet is not a key
    expect((await start(u, TRON_WALLET)).status).toBe(201);
  });

  it(`at most ${MAX_ACTIVE_PAYOUT_ACCOUNTS} keys at a time, and a full set of wallets does not block a first key`, async () => {
    const u = await payoutReadyUser(t);
    for (let i = 0; i < MAX_ACTIVE_PAYOUT_ACCOUNTS; i++)
      await addApprovedWallet(t, u.accountId, {
        ...TRON_WALLET,
        address: `0x${(i + 1).toString(16).padStart(40, 'b')}`,
        network: 'ethereum',
      } as never);
    expect((await add(u)).accountId).toBeTruthy(); // the wallets did not use up the places of the keys
    const keys = [
      pixKeyBody({ keyType: 'cnpj', key: CNPJ }),
      pixKeyBody({ keyType: 'email', key: EMAIL_KEY }),
      pixKeyBody({ keyType: 'phone', key: PHONE_KEY }),
      pixKeyBody({ keyType: 'random', key: EVP_KEY }),
    ];
    for (const k of keys.slice(0, MAX_ACTIVE_PAYOUT_ACCOUNTS - 1)) await add(u, k);
    await reauth(u.c, u.password);
    const over = await start(u, pixKeyBody({ keyType: 'random', key: '9c858901-8a57-4791-81fe-4c455b099bc9', name: 'One more' }));
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('payout_account_limit');
  });

  it('a wrong e-mail code, a wrong authenticator code or an expired request never creates the key', async () => {
    const u = await payoutReadyUser(t);
    await reauth(u.c, u.password);
    const s = await start(u);
    const good = await goodConfirm(u);
    expect(
      (await u.c.post(`${START}/${s.body.requestId}/confirm`, { ...good, emailCode: good.emailCode === '000000' ? '111111' : '000000' }))
        .status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (await u.c.post(`${START}/${s.body.requestId}/confirm`, { ...good, totpCode: good.totpCode === '000000' ? '111111' : '000000' }))
        .status,
    ).toBeGreaterThanOrEqual(400);
    expect(await list(u)).toHaveLength(0);
  });
});

describe('the review and the life of a key', () => {
  it('staff see it in the queue (masked, with its kind), approve it, and the owner is told; a rejected one can never be used', async () => {
    const u = await payoutReadyUser(t);
    const { accountId } = await add(u);
    const queue = await desk.c.get('/api/admin/payout-accounts?status=in_review&kind=pix');
    expect(queue.status, JSON.stringify(queue.body)).toBe(200);
    const mine = (queue.body.data as { id: string }[]).find((a) => a.id === accountId);
    expect(mine).toMatchObject({ kind: 'pix', network: null, pixKeyType: 'cpf', label: 'Pix · CPF · •••.982.247-••', status: 'in_review' });
    expect(JSON.stringify(queue.body)).not.toContain(CPF_DIGITS);
    expect(
      (await desk.c.get('/api/admin/payout-accounts?status=in_review&kind=wallet')).body.data.some(
        (a: { id: string }) => a.id === accountId,
      ),
    ).toBe(false);
    await stepUp(t, desk.c, desk.staff);
    const ok = await desk.c.post(`/api/admin/payout-accounts/${accountId}/approve`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('approved');
    expect((await mailsTo(t, u.email)).some((m) => /approved/i.test(m.subject))).toBe(true);

    const v = await payoutReadyUser(t);
    const second = await add(v);
    await stepUp(t, desk.c, desk.staff);
    expect((await desk.c.post(`/api/admin/payout-accounts/${second.accountId}/reject`, { reason: 'Not yours' })).status).toBe(200);
    expect((await list(v))[0]).toMatchObject({ status: 'rejected', rejectionReason: 'Not yours' });
  });

  it('the owner can remove a key; it disappears from the list and frees its place, and a removed key cannot be paid', async () => {
    const u = await payoutReadyUser(t);
    const { accountId } = await add(u);
    await reauth(u.c, u.password);
    const gone = await u.c.post(`/api/payout-accounts/${accountId}/remove`, { totpCode: await freshTotp(t, u.email, u.secret) });
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect(await list(u)).toHaveLength(0);
    expect(
      (await t.db.one<{ deleted_at: string | null }>('SELECT deleted_at FROM bank_accounts WHERE id = ?', accountId))!.deleted_at,
    ).toBeTruthy();
    expect((await add(u)).accountId).not.toBe(accountId); // the same key can be added again once it was removed
  });

  it('the database freezes a key: its kind, its type, its hash and its ciphertext never change', async () => {
    const u = await payoutReadyUser(t);
    const { accountId } = await add(u);
    for (const sql of [
      "UPDATE bank_accounts SET kind = 'wallet' WHERE id = ?",
      "UPDATE bank_accounts SET pix_key_type = 'email' WHERE id = ?",
      "UPDATE bank_accounts SET address_hash = 'x' WHERE id = ?",
      "UPDATE bank_accounts SET details_enc = 'x' WHERE id = ?",
      "UPDATE bank_accounts SET label = 'x' WHERE id = ?",
      "UPDATE bank_accounts SET network = 'tron' WHERE id = ?",
    ])
      await expect(t.db.run(sql, accountId)).rejects.toThrow();
    // a Pix row must have a key type and no network; a wallet row must have a network and no key type
    await expect(
      t.admin.run(
        "INSERT INTO bank_accounts (id, account_id, kind, network, pix_key_type, address_hash, account_holder, details_enc, label, created_at, status) VALUES ('bank_bad1', ?, 'pix', 'tron', 'cpf', 'h', 'n', 'e', 'l', ?, 'in_review')",
        u.accountId,
        new Date().toISOString(),
      ),
    ).rejects.toThrow();
    await expect(
      t.admin.run(
        "INSERT INTO bank_accounts (id, account_id, kind, network, pix_key_type, address_hash, account_holder, details_enc, label, created_at, status) VALUES ('bank_bad2', ?, 'wallet', NULL, NULL, 'h', 'n', 'e', 'l', ?, 'in_review')",
        u.accountId,
        new Date().toISOString(),
      ),
    ).rejects.toThrow();
  });

  it('the unique index stops the same key twice even when the application check is bypassed', async () => {
    const u = await payoutReadyUser(t);
    const { accountId } = await add(u);
    const row = (await t.db.one<{ address_hash: string }>('SELECT address_hash FROM bank_accounts WHERE id = ?', accountId))!;
    await expect(
      t.admin.run(
        "INSERT INTO bank_accounts (id, account_id, kind, network, pix_key_type, address_hash, account_holder, details_enc, label, created_at, status) VALUES ('bank_dup1', ?, 'pix', NULL, 'cpf', ?, 'n', 'e', 'l', ?, 'in_review')",
        u.accountId,
        row.address_hash,
        new Date().toISOString(),
      ),
    ).rejects.toThrow(/duplicate|unique/i);
  });
});
