import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffPermission } from '@cashew/shared';
import {
  inFuture,
  merchant,
  merchantPayoutTerms,
  mockStaffApi,
  page,
  payoutAccount,
  payoutSettings,
  staffSession,
  verificationDetail,
  withdrawal,
  type Routes,
} from '../../test/admin';
import { renderAppIn } from '../../test/helpers';

vi.setConfig({ testTimeout: 150000 });
configure({ asyncUtilTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());

const ACCOUNT = 'acct_merchant_0000001';
const me = (perms: readonly StaffPermission[]): Routes => ({
  'GET /api/admin/auth/session': { body: staffSession('admin', { permissions: [...perms], stepUpUntil: inFuture() }) },
});

describe('Staff console › Merchants in Portuguese', () => {
  it('the merchant page: sections, labels and buttons are Portuguese; names, ids, e-mails and wallet labels are untouched', async () => {
    mockStaffApi({
      ...me([
        'merchants:read',
        'merchants:block',
        'kyc:review',
        'chargebacks:read',
        'payouts:read',
        'payout_accounts:read',
        'payout_settings:manage',
      ]),
      [`GET /api/admin/merchants/${ACCOUNT}`]: {
        body: {
          ...merchant({ kycStatus: 'pending_review' }),
          kycSubmittedAt: '2026-04-01T09:00:00.000Z',
          kycReviewedAt: null,
          kycRejectionReason: null,
          blockedBy: null,
          blockReason: null,
          users: [merchant().owner],
          payoutAccounts: [payoutAccount()],
          live: [{ currency: 'EUR', payments: 4, volume: 50_000, fees: 1_500, balance: 40_000 }],
          recentPayments: [],
          recentActivity: [{ id: 1, type: 'login.success', ts: '2026-04-03T10:00:00.000Z', ip: '203.0.113.9' }],
        },
      },
      [`GET /api/admin/merchants/${ACCOUNT}/payout-terms`]: { body: merchantPayoutTerms() },
    });
    await renderAppIn(`/admin/merchants/${ACCOUNT}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Grace Hopper' })).toBeInTheDocument();
    expect(document.body.textContent).toContain(' · cadastro em ');
    expect(screen.getByRole('link', { name: 'Analisar verificação' })).toHaveAttribute('href', `/admin/verifications/${ACCOUNT}`);
    expect(screen.getAllByRole('link', { name: 'Chargebacks' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Bloquear conta' })).toBeInTheDocument();
    for (const h of ['Status da conta', 'Números em produção', 'Pessoas', 'Carteiras de saque', 'Condições de saque', 'Atividade recente'])
      expect(screen.getAllByText(h).length).toBeGreaterThan(0);
    expect(screen.getByText('Volume em EUR')).toBeInTheDocument();
    expect(screen.getByText(/4 pagamentos/)).toBeInTheDocument();
    expect(screen.getByText('E-mail verificado')).toBeInTheDocument();
    expect(await screen.findByText('Taxa por saque')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Carteiras de saque deste lojista' })).toBeInTheDocument();
    const wallets = screen.getByRole('table', { name: 'Carteiras de saque deste lojista' });
    for (const h of ['Carteira', 'Endereço', 'Status', 'Adicionado'])
      expect(within(wallets).getByRole('columnheader', { name: h })).toBeInTheDocument();
    // data and API terms are untouched
    expect(within(wallets).getByText('Main wallet')).toBeInTheDocument();
    expect(within(wallets).getByText('Tron (TRC20) · TXyz12…9aBc')).toBeInTheDocument();
    expect(screen.getByText('login.success')).toBeInTheDocument();
    expect(screen.getByText(ACCOUNT)).toBeInTheDocument();
    for (const english of ['Review verification', 'Block account', 'Live figures', 'Payout wallets', 'Recent activity'])
      expect(screen.queryByText(english)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Bloquear conta' }));
    expect(await screen.findByRole('heading', { name: 'Bloquear esta conta?' })).toBeInTheDocument();
  });

  it('the withdrawal desk: headers, buttons, tabs and messages are Portuguese; ids, hashes and wallet labels are untouched', async () => {
    mockStaffApi({
      ...me(['payouts:read', 'payouts:process', 'merchants:read']),
      'GET /api/admin/withdrawals': page([withdrawal()]),
    });
    await renderAppIn('/admin/withdrawals', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Saques' })).toBeInTheDocument();
    expect(screen.getByText(/^Saques em produção à espera da equipe, em USDT e por Pix/)).toBeInTheDocument();
    expect(await screen.findByText('Tron (TRC20) · TXyz12…9aBc')).toBeInTheDocument();
    expect(screen.getByText('po_0000000000000001')).toBeInTheDocument();
    for (const tab of ['Pendente', 'Em trânsito', 'Pago', 'Falhou', 'Cancelado'])
      expect(screen.getByRole('tab', { name: tab })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Saques: pendente' });
    for (const h of ['Solicitado', 'Lojista', 'Enviar', 'Destino', 'Status'])
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(within(table).getByText(/− taxa/)).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Marcar po_0000000000000001 como pago' })).toHaveTextContent('Marcar pago');
    expect(within(table).getByRole('button', { name: 'Iniciar po_0000000000000001' })).toHaveTextContent('Iniciar');
    expect(within(table).getByRole('link', { name: 'Abrir lojista Grace Hopper' })).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(screen.getByLabelText('Rede')).toBeInTheDocument();
    for (const english of ['Requested', 'Destination', 'Mark paid', 'Withdrawals']) expect(screen.queryByText(english)).toBeNull();

    await userEvent.click(within(table).getByRole('button', { name: 'Iniciar po_0000000000000001' }));
    expect(await screen.findByRole('heading', { name: 'Iniciar este saque?' })).toBeInTheDocument();
    expect(screen.getByText(/Depois de iniciado, o lojista não pode mais cancelar o saque\./)).toBeInTheDocument();
  });

  it('the verification page and the payout settings: Portuguese texts, while the data the merchant typed stays as it is', async () => {
    mockStaffApi({
      ...me(['merchants:read', 'kyc:review', 'payouts:read', 'payout_settings:manage']),
      [`GET /api/admin/verifications/${ACCOUNT}`]: { body: verificationDetail() },
      'GET /api/admin/payout-settings': { body: payoutSettings() },
    });
    await renderAppIn(`/admin/verifications/${ACCOUNT}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Grace Hopper' })).toBeInTheDocument();
    expect(screen.getByText('Esta solicitação aguarda uma decisão')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aprovar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rejeitar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir lojista' })).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(screen.getByRole('button', { name: 'Mostrar número de registro' })).toBeInTheDocument();
    expect(screen.getByText('Documentos enviados', { selector: 'caption' })).toBeInTheDocument();
    expect(screen.getAllByText('Acme GmbH').length).toBeGreaterThan(0); // typed by the merchant
    expect(screen.getByRole('link', { name: 'Baixar register.pdf' })).toBeInTheDocument();
    expect(screen.getByText('Handelsregisterauszug')).toBeInTheDocument(); // a name from the country rules of a German document
    expect(screen.queryByText('Approve')).toBeNull();
    expect(screen.queryByText('Documents')).toBeNull();
  });

  it('the payout settings page is Portuguese', async () => {
    mockStaffApi({ ...me(['payouts:read', 'payout_settings:manage']), 'GET /api/admin/payout-settings': { body: payoutSettings() } });
    await renderAppIn('/admin/payout-settings', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Configurações de saque' })).toBeInTheDocument();
    expect(await screen.findByText('Taxa e mínimos')).toBeInTheDocument();
    expect(screen.getByLabelText('Taxa por saque (USD)')).toBeInTheDocument();
    expect(screen.getByText('Cotação de EUR para USD')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar configurações' })).toBeInTheDocument();
    expect(screen.queryByText('Save settings')).toBeNull();

    await userEvent.clear(screen.getByLabelText('Taxa por saque (USD)'));
    await userEvent.type(screen.getByLabelText('Taxa por saque (USD)'), 'abc');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    expect(await screen.findByText('A taxa: use apenas números, com no máximo 2 casas decimais')).toBeInTheDocument();
  });
});
