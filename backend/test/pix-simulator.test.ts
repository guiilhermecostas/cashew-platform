import { describe, expect, it } from 'vitest';
import {
  PIX_SIMULATED_EXPIRY_SECONDS,
  PIX_SIMULATED_MED_SECONDS,
  PIX_SIMULATED_PAY_SECONDS,
  PIX_SIMULATED_REFUND_SECONDS,
  PIX_TEST_DOCUMENTS,
  normalizeBrTaxId,
} from '@cashew/shared';
import { SandboxPixGateway } from '../src/modules/gateway/pix/simulator.js';
import type { PixChargeInput, PixLookupContext } from '../src/modules/gateway/pix/types.js';
import { GatewayError } from '../src/modules/gateway/types.js';

const gw = new SandboxPixGateway();
const T0 = new Date('2026-11-30T12:00:00.000Z');
const input = (taxId: string): PixChargeInput => ({
  sessionId: 'pay_AAAAAAAAAAAAAAAAAAAAAA',
  accountId: 'acct_x',
  mode: 'test',
  amount: 5_000,
  description: null,
  customer: { name: 'Teste', email: 'teste@example.com', taxId, phone: null },
  ip: null,
  postbackUrl: 'https://app.example/webhooks/pix/x',
  expiresInDays: 1,
  now: T0,
});
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const ctx = (over: Partial<PixLookupContext> & { created: Awaited<ReturnType<SandboxPixGateway['createCharge']>> }): PixLookupContext => ({
  createdAt: T0.toISOString(),
  expiresAt: over.created.expiresAt,
  paidAt: null,
  scenario: over.created.scenario ?? null,
  amount: 5_000,
  status: 'pending',
  refundRequestedAt: null,
  now: T0,
  ...over,
});

describe('the Pix simulator (test mode)', () => {
  it('every test document is a valid CPF, and the scenarios are the ones the documentation shows', () => {
    for (const d of PIX_TEST_DOCUMENTS) expect(normalizeBrTaxId(d.document)?.kind, d.document).toBe('cpf');
    expect(PIX_TEST_DOCUMENTS.map((d) => d.scenario)).toEqual(['paid', 'expired', 'med', 'unavailable']);
  });

  it('hands out a plainly fake code and a QR image of it, expiring after the simulated lifetime', async () => {
    const c = await gw.createCharge(input('52998224725'));
    expect(c.providerRef).toMatch(/^sbx_pix_/);
    expect(c.copyPaste).toMatch(/^CASHEW-TEST-PIX-NOT-PAYABLE-/);
    expect(c.copyPaste.startsWith('000201')).toBe(false); // not a valid Pix code: no bank app can pay it
    expect(c.qrImage).toMatch(/^data:image\/png;base64,/);
    expect(Date.parse(c.expiresAt) - T0.getTime()).toBe(PIX_SIMULATED_EXPIRY_SECONDS * 1000);
    expect(c.scenario).toBe('paid');
    expect(gw.name).toBe('sandbox');
  });

  it('any other valid document behaves like the first line (the payment)', async () => {
    expect((await gw.createCharge(input('12345678909'))).scenario).toBe('paid');
  });

  it('paid: waits, then pays the amount', async () => {
    const created = await gw.createCharge(input('52998224725'));
    expect(await gw.lookup('x', ctx({ created, now: at(PIX_SIMULATED_PAY_SECONDS - 1) }))).toEqual({ state: 'awaiting' });
    expect(await gw.lookup('x', ctx({ created, now: at(PIX_SIMULATED_PAY_SECONDS) }))).toEqual({ state: 'paid', paidAmount: 5_000 });
    expect(await gw.lookup('x', ctx({ created, status: 'paid', now: at(600) }))).toEqual({ state: 'paid', paidAmount: 5_000 });
  });

  it('expired: nobody pays, the charge expires with its lifetime', async () => {
    const created = await gw.createCharge(input('11144477735'));
    expect(created.scenario).toBe('expired');
    expect(await gw.lookup('x', ctx({ created, now: at(60) }))).toEqual({ state: 'awaiting' });
    expect(await gw.lookup('x', ctx({ created, now: at(PIX_SIMULATED_EXPIRY_SECONDS) }))).toEqual({
      state: 'expired',
      reason: 'pix_expired',
    });
  });

  it('med: pays, then the bank takes it back', async () => {
    const created = await gw.createCharge(input('39053344705'));
    expect(await gw.lookup('x', ctx({ created, now: at(PIX_SIMULATED_PAY_SECONDS) }))).toEqual({ state: 'paid', paidAmount: 5_000 });
    expect(await gw.lookup('x', ctx({ created, status: 'paid', now: at(PIX_SIMULATED_MED_SECONDS - 1) }))).toEqual({
      state: 'paid',
      paidAmount: 5_000,
    });
    expect(await gw.lookup('x', ctx({ created, status: 'paid', now: at(PIX_SIMULATED_MED_SECONDS) }))).toEqual({ state: 'med' });
    expect(await gw.lookup('x', ctx({ created, status: 'med', now: at(900) }))).toEqual({ state: 'med' });
  });

  it('unavailable: nothing is created', async () => {
    const e = await gw.createCharge(input('16899535009')).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GatewayError);
    expect((e as GatewayError).kind).toBe('unavailable');
  });

  it('a refund can be asked for a paid charge only, and is confirmed a few seconds later', async () => {
    const created = await gw.createCharge(input('52998224725'));
    expect(await gw.refund('x', { status: 'paid' })).toBe('requested');
    expect(await gw.refund('x', { status: 'pending' })).toBe('not_allowed');
    expect(await gw.refund('x', { status: 'refunded' })).toBe('not_allowed');
    const asked = at(100).toISOString();
    const base = { created, status: 'refund_requested' as const, refundRequestedAt: asked };
    expect(await gw.lookup('x', ctx({ ...base, now: at(100 + PIX_SIMULATED_REFUND_SECONDS - 1) }))).toEqual({ state: 'refund_requested' });
    expect(await gw.lookup('x', ctx({ ...base, now: at(100 + PIX_SIMULATED_REFUND_SECONDS) }))).toEqual({ state: 'refunded' });
    expect(await gw.lookup('x', ctx({ created, status: 'refunded', now: at(900) }))).toEqual({ state: 'refunded' });
  });

  it('a charge already expired stays expired', async () => {
    const created = await gw.createCharge(input('52998224725'));
    expect(await gw.lookup('x', ctx({ created, status: 'expired', now: at(900) }))).toEqual({ state: 'expired', reason: 'pix_expired' });
  });
});
