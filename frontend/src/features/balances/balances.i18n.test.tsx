import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAYOUT_STATUSES, type PayoutDto, type WithdrawalTerms } from '@cashew/shared';
import { setActiveLocale } from '../../i18n';
import { mockApi, renderAppIn, session } from '../../test/helpers';
import { payoutStatusLabel } from './PayoutStatus';
import { rateText, usdt, withdrawalAmount } from './payoutFormat';
import { payoutDestination } from './serverTexts';
import { blockedReason, requirementLabel } from './payoutRequirements';
import { classifyPayoutError } from './payoutErrors';
import { validateWithdrawalAmount } from './payoutValidation';
import { ApiError } from '../../lib/api';

/** Balances and the withdrawal flow in Brazilian Portuguese (ADR-0028). */
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 6000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());
const nbsp = (s: string) => s.replace(/\s/g, ' ');

const payout = (over: Partial<PayoutDto> = {}): PayoutDto => ({
  id: 'po_1',
  mode: 'test',
  currency: 'USD',
  amount: 10_000,
  status: 'pending',
  destination: 'Tron (TRC20) · TXyz12…9aBc',
  network: 'tron',
  fee: 500,
  usdtAmount: 9_500,
  exchangeRate: null,
  txHash: null,
  createdAt: '2026-01-03T10:00:00.000Z',
  failureReason: null,
  ...over,
});
const terms: WithdrawalTerms = {
  feeUsd: 500,
  minUsd: 10_000,
  minEur: 10_000,
  minBrl: 10_000,
  eurUsdRatePpm: 1_085_000,
  brlUsdRatePpm: 180_000,
  rateUpdatedAt: '2026-01-01T00:00:00.000Z',
  maxWithdrawalUsd: 5_000_000,
  maxDailyUsd: 10_000_000,
  walletCooloffHours: 24,
  pausedUntil: null,
};
const serve = (payouts: PayoutDto[]) =>
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url.startsWith('/api/balances')) {
      return {
        body: {
          mode: 'test',
          settlementDays: 2,
          balances: [
            { currency: 'USD', available: 123_456, pending: 5_000 },
            { currency: 'EUR', available: 2_000, pending: 0 },
          ],
        },
      };
    }
    if (url.startsWith('/api/payouts/terms')) return { body: terms };
    if (url.startsWith('/api/payouts')) return { body: { data: payouts, nextCursor: null } };
    return undefined;
  });

describe('Balances in Portuguese', () => {
  it('translates the page, the cards, the settlement banner (with its bold parts) and the table', async () => {
    serve([
      payout({ id: 'po_1', status: 'pending' }),
      payout({ id: 'po_2', status: 'in_transit' }),
      payout({ id: 'po_3', status: 'paid', txHash: '0xabcdef0123456789abcdef' }),
      payout({ id: 'po_4', status: 'failed', failureReason: 'Rejected by the wallet provider' }),
      payout({ id: 'po_5', status: 'canceled' }),
    ]);
    await renderAppIn('/balances', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: 'Saldos' })).toBeInTheDocument();
    expect(screen.getByText('Saldos de teste. Nenhum dinheiro real é movimentado.')).toBeInTheDocument();
    const usd = await screen.findByRole('article', { name: 'Saldo em USD' });
    expect(within(usd).getByText('Dólares americanos')).toBeInTheDocument();
    expect(nbsp(usd.textContent!)).toContain('US$ 1.234,56');
    expect(within(usd).getByText('Disponível')).toBeInTheDocument();
    expect(within(usd).getByText('Pendente')).toBeInTheDocument();
    expect(within(usd).getByRole('button', { name: 'Sacar' })).toBeEnabled();
    const eur = screen.getByRole('article', { name: 'Saldo em EUR' });
    expect(within(eur).getByText('Euros')).toBeInTheDocument();
    expect(within(eur).getByText(/Os saques começam em/)).toBeInTheDocument(); // 20.00 is under the minimum
    // the banner keeps its bold words
    const banner = screen.getByText('Como funciona a liquidação (teste: cerca de 2 minutos)').closest('[role], div')!.parentElement!;
    expect(banner.textContent).toContain('aparece primeiro como Pendente no seu saldo');
    expect([...banner.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['Pendente', 'Disponível']);
    expect(banner.textContent).toContain('liquidação leva 2 dias (D+2)');
    // the table of withdrawals
    const table = screen.getByRole('table', { name: 'Saques' });
    for (const h of ['Valor', 'Você recebe', 'Status', 'Destino', 'Solicitado em'])
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    for (const s of ['Pendente', 'Em trânsito', 'Pago', 'Falhou', 'Cancelado']) expect(within(table).getByText(s)).toBeInTheDocument();
    expect(nbsp(table.textContent!)).toContain('taxa US$ 5,00');
    expect(table.textContent).toContain('95,00 USDT');
    expect(within(table).getByRole('button', { name: /^Cancelar saque de US\$/ })).toBeInTheDocument();
    for (const english of ['Balances', 'Available', 'Withdraw', 'You receive', 'Destination', 'Requested', 'In transit'])
      expect(screen.queryByText(english)).not.toBeInTheDocument();
  });

  it('the withdrawal dialog: texts, the quote, the validation messages and the minimum in the language of the screen', async () => {
    const user = userEvent.setup();
    serve([]);
    await renderAppIn('/balances', 'pt-BR');
    await user.click((await screen.findAllByRole('button', { name: 'Sacar' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Sacar USD em USDT' });
    expect(
      within(dlg).getByText(/Simulado: nada é enviado\. Os saques de teste passam de Pendente para Em trânsito e depois Pago/),
    ).toBeInTheDocument();
    const amount = within(dlg).getByLabelText(/^Valor \(USD\)/);
    expect(nbsp(dlg.textContent!)).toMatch(/Disponível: US\$ 1\.234,56/);
    expect(nbsp(dlg.textContent!)).toMatch(/Mínimo: US\$ 100,00/);
    await user.type(amount, '5');
    await user.click(within(dlg).getByRole('button', { name: 'Solicitar saque' }));
    expect(
      nbsp(
        await within(dlg)
          .findByText(/O saque mínimo é/)
          .then((n) => n.textContent!),
      ),
    ).toBe('O saque mínimo é US$ 100,00.');
    await user.clear(amount);
    await user.type(amount, '150.00');
    const summary = await within(dlg)
      .findByRole('group', { name: 'O que você vai receber' })
      .catch(() => within(dlg).findByLabelText('O que você vai receber'));
    expect(within(summary).getByText('Taxa')).toBeInTheDocument();
    expect(within(summary).getByText('Você recebe')).toBeInTheDocument();
    expect(summary.textContent).toContain('145,00 USDT');
    await user.click(within(dlg).getByRole('button', { name: 'Usar o valor total' }));
    expect(amount).toHaveValue('1234.56');
    expect(within(dlg).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    expect(within(dlg).queryByText('Request withdrawal')).not.toBeInTheDocument();
  });
});

describe('texts built by the balances helpers', () => {
  it('the status of a withdrawal, in the words of the glossary', async () => {
    await setActiveLocale('pt-BR');
    expect(PAYOUT_STATUSES.map(payoutStatusLabel)).toEqual(['Pendente', 'Em trânsito', 'Pago', 'Falhou', 'Cancelado']);
  });

  it('amounts: USDT and the minimum/limit wording follow the decimal separator of the language', async () => {
    expect(rateText('1.0850')).toBe('1.0850');
    expect(payoutDestination('Test wallet (simulated)')).toBe('Test wallet (simulated)');
    expect(usdt(9_500)).toBe('95.00 USDT');
    expect(withdrawalAmount(10_000, 'USD')).toBe('US$100.00'); // English is exactly what it was
    expect(withdrawalAmount(10_000, 'EUR')).toBe('€100.00');
    await setActiveLocale('pt-BR');
    expect(usdt(9_500)).toBe('95,00 USDT');
    expect(withdrawalAmount(10_000, 'USD')).toBe('US$ 100,00');
    expect(withdrawalAmount(123_456, 'EUR')).toBe('€ 1.234,56');
    expect(rateText('1.0850')).toBe('1,0850');
    expect(payoutDestination('Test wallet (simulated)')).toBe('Carteira de teste (simulada)');
    expect(payoutDestination('Tron (TRC20) · TXyz12…9aBc')).toBe('Tron (TRC20) · TXyz12…9aBc'); // a real wallet label is never touched
  });

  it('validation messages and requirement lines', async () => {
    await setActiveLocale('pt-BR');
    expect(validateWithdrawalAmount('', 50_000, 'USD', 10_000)).toEqual({ ok: false, message: 'Informe um valor.' });
    expect(validateWithdrawalAmount('abc', 50_000, 'USD', 10_000)).toMatchObject({
      message: 'Use apenas números, com no máximo 2 casas decimais (ex.: 150.00).',
    });
    expect(validateWithdrawalAmount('90', 50_000, 'USD', 10_000)).toMatchObject({ message: 'O saque mínimo é US$ 100,00.' });
    expect(validateWithdrawalAmount('200', 15_000, 'USD', 10_000)).toMatchObject({ message: 'Você pode sacar no máximo US$ 150,00.' });
    expect(validateWithdrawalAmount('200', 5_000, 'USD', 10_000)).toMatchObject({
      message: 'Seu saldo disponível está abaixo do saque mínimo.',
    });
    expect(requirementLabel('identity', true)).toBe('Identidade verificada');
    expect(requirementLabel('two_step', false)).toMatch(/verificação em duas etapas/);
    const open = [
      { id: 'identity', required: true, met: false },
      { id: 'two_step', required: true, met: false },
    ] as never;
    expect(blockedReason(open, [])).toBe('Conclua as 2 etapas acima para sacar em produção.');
    expect(blockedReason([{ id: 'identity', required: true, met: false }] as never, [])).toBe(
      'Conclua a etapa acima para sacar em produção.',
    );
  });

  it('a failed request is explained in Portuguese, and a message the server wrote in English is still recognised by its content', async () => {
    await setActiveLocale('pt-BR');
    const f = classifyPayoutError(new ApiError(403, 'kyc_required', 'Complete identity verification to use live mode.'), 'live');
    expect(f).toMatchObject({
      kind: 'banner',
      message: 'Verifique sua identidade para sacar em produção.',
      action: { to: '/onboarding', label: 'Verificar identidade' },
    });
    expect(classifyPayoutError(new ApiError(400, 'code_invalid', 'x'), 'live')).toMatchObject({ kind: 'field', field: 'totpCode' });
    const changed = classifyPayoutError(
      new ApiError(409, 'conflict', 'The fee or the exchange rate changed. Review the new amount.'),
      'live',
    );
    expect(changed).toMatchObject({ kind: 'banner', refreshTerms: true }); // decided by the SERVER's text, whatever language is shown
  });
});
