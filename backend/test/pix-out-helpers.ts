import { randomBytes } from 'node:crypto';
import type { PixKeyAccountRequestBody } from '@cashew/shared';
import { insertPayoutAccount } from '../src/modules/payout-accounts/accounts.js';
import { addLedger, freshTotp, payoutReadyUser, reauth, type Client, type TestCtx } from './helpers.js';

/** Valid Pix keys (the checksums are real; the people are nobody): one per kind. */
export const CPF = '529.982.247-25';
export const CPF_DIGITS = '52998224725';
export const CNPJ = '11.222.333/0001-81';
export const EMAIL_KEY = 'pagamentos@example.com';
export const PHONE_KEY = '(11) 98765-4321';
export const EVP_KEY = '123e4567-e89b-42d3-a456-426614174000';

export const pixKeyBody = (over: Partial<PixKeyAccountRequestBody> = {}): PixKeyAccountRequestBody =>
  ({ kind: 'pix', keyType: 'cpf', key: CPF_DIGITS, name: 'Main Pix key', ...over }) as PixKeyAccountRequestBody;

/** Everything a Pix withdrawal needs, with the waiting periods OFF (the tests of those rules switch them on explicitly). */
export async function pixSetup(t: TestCtx): Promise<void> {
  await t.db.run('UPDATE payout_settings SET pix_out_cooloff_hours = 0 WHERE id = 1');
}

/** A merchant who can withdraw to Pix: verified, two-factor on, an APPROVED Pix key and live BRL funds (centavos). */
export async function pixMerchant(t: TestCtx, funds = 5_000_000) {
  const u = await payoutReadyUser(t);
  const key = await insertPayoutAccount(t.app.ctx, { accountId: u.accountId, body: pixKeyBody(), status: 'approved', reviewedBy: 'test' });
  if (funds) await addLedger(t, u.accountId, 'live', 'BRL', funds);
  return { ...u, keyId: key.id };
}
export type PixMerchant = Awaited<ReturnType<typeof pixMerchant>>;

/** A dashboard Pix withdrawal request the way the app sends it (password confirmed, a fresh code, an Idempotency-Key). */
export async function pixWithdraw(
  t: TestCtx,
  m: Pick<PixMerchant, 'c' | 'email' | 'password' | 'secret' | 'keyId'>,
  amount: number,
  over: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  await reauth(m.c, m.password);
  const mode = (over.mode as string | undefined) ?? 'live';
  const code = mode === 'live' ? { totpCode: await freshTotp(t, m.email, m.secret) } : {};
  return m.c.post('/api/payouts', { mode: 'live', currency: 'BRL', amount, payoutAccountId: m.keyId, ...code, ...over }, headers);
}

/** Both switches on, set the way staff and the owner do (the HTTP flows have their own tests). */
export async function switchPixOutOn(t: TestCtx, accountId: string, opts: { staff?: boolean; merchant?: boolean } = {}) {
  const now = new Date().toISOString();
  await t.admin.run(
    'UPDATE accounts SET pix_out_staff_enabled_at = ?, pix_out_enabled_at = ? WHERE id = ?',
    opts.staff === false ? null : now,
    opts.merchant === false ? null : now,
    accountId,
  );
}

/** A live secret key WITH the PIX OUT permission, created through the real endpoint (owner, password, fresh code). Returns its secret and id. */
export async function pixOutKey(t: TestCtx, m: Pick<PixMerchant, 'c' | 'email' | 'password' | 'secret'>) {
  await reauth(m.c, m.password);
  const r = await m.c.post('/api/developers/keys', {
    name: 'pix-out',
    mode: 'live',
    pixOut: true,
    totpCode: await freshTotp(t, m.email, m.secret),
  });
  if (r.status !== 201) throw new Error(`pix out key failed ${JSON.stringify(r.body)}`);
  return { secret: r.body.secret as string, id: r.body.key.id as string };
}

export const idemKey = () => randomBytes(12).toString('hex');
export const balanceOf = async (c: Client, currency = 'BRL', mode = 'live') =>
  Number((await c.get(`/api/balances?mode=${mode}`)).body.balances.find((b: { currency: string }) => b.currency === currency).available);
