import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAppIn } from '../../test/helpers';
import { acquirerStatus, feeDefaults, inFuture, mockStaffApi, preview, savedKeys, staffSession, type Routes } from '../../test/admin';

/** The staff console's fees and payment-partner screens in Brazilian Portuguese (ADR-0028): texts translated; API terms and data untouched. */
vi.setConfig({ testTimeout: 90_000 });
configure({ asyncUtilTimeout: 30_000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const as: Routes = { 'GET /api/admin/auth/session': { body: staffSession('admin', { stepUpUntil: inFuture() }) } };
const MBWAY = {
  source: 'none',
  configured: false,
  state: 'ok',
  clientId: null,
  publicKeyHint: null,
  secretKeyHint: null,
  verifiedAt: null,
  updatedAt: null,
  updatedBy: null,
  webhookUrl: 'https://pay.example.test/webhooks/eaglepay',
};

describe('Fees in Portuguese', () => {
  const serve = () =>
    mockStaffApi({
      ...as,
      'GET /api/admin/fees/defaults': { body: feeDefaults() },
      'GET /api/admin/fees/preview': { body: preview({ fee: 320, net: 9_680, percentBps: 290, fixedAmount: 30, source: 'default' }) },
    });

  it('translates the page, the tables, the badges and the calculator; currency codes and data stay as they are', async () => {
    serve();
    await renderAppIn('/admin/fees', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: 'Taxas' })).toBeInTheDocument();
    expect(screen.getByText(/As taxas padrão, cobradas de todo lojista que não tem uma taxa própria/)).toBeInTheDocument();

    const rules = await screen.findByRole('table', { name: 'Taxas padrão da plataforma' });
    for (const h of ['Forma de pagamento', 'Moeda', 'Parcelas', 'Taxa', 'Última alteração'])
      expect(within(rules).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(await within(rules).findAllByText('Qualquer método')).toHaveLength(2);
    expect(within(rules).getAllByText('Qualquer')).toHaveLength(2); // any installments
    expect(within(rules).getAllByText('USD').length).toBeGreaterThan(0); // a currency code is not translated
    expect(within(rules).getAllByText('System')).toHaveLength(2); // returned by the server: data
    expect(
      within(rules).getAllByRole('button', { name: /^Alterar a taxa de qualquer método, USD, qualquer número de parcelas$/ }),
    ).toHaveLength(1);
    expect(within(rules).queryByRole('button', { name: /^Remover a taxa de/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar uma taxa' })).toBeInTheDocument();

    const schedule = screen.getByRole('table', { name: /Taxas aplicadas a um pagamento à vista/ });
    expect(within(schedule).getByRole('columnheader', { name: 'Origem' })).toBeInTheDocument();
    expect(within(schedule).getAllByText('Padrão').length).toBeGreaterThan(0);
    expect(within(schedule).getAllByText('À vista').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'O que os lojistas sem taxa personalizada pagam' })).toBeInTheDocument();

    const calc = screen.getByRole('region', { name: 'Calculadora de taxas' });
    expect(within(calc).getByText('Quanto um pagamento pagaria de taxa agora. Nada é salvo.')).toBeInTheDocument();
    expect(within(calc).getByLabelText('Valor')).toBeInTheDocument();
    expect(within(calc).getByLabelText('Moeda')).toBeInTheDocument();
    expect(await within(calc).findByText('O lojista recebe')).toBeInTheDocument();
    expect(within(calc).getByText('Taxa aplicada')).toBeInTheDocument();
    expect(within(calc).getByText('Taxa da plataforma')).toBeInTheDocument();
    expect(within(calc).getByText(/de .* = .*, mais .* fixos\./)).toBeInTheDocument();
  });

  it('the add-a-rate dialog and its validation messages are in Portuguese', async () => {
    serve();
    await renderAppIn('/admin/fees', 'pt-BR');
    await userEvent.click(await screen.findByRole('button', { name: 'Adicionar uma taxa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adicionar uma taxa' });
    expect(within(dialog).getByText(/Vale para pagamentos criados a partir de agora/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Forma de pagamento')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Porcentagem (%)')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Valor fixo (USD)')).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: 'Qualquer número' })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: '1 (à vista)' })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: 'Qualquer moeda' })).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText('Porcentagem (%)'), '2.999');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar taxa' }));
    expect(await within(dialog).findByText('Use um número com no máximo duas casas decimais, como 2,9')).toBeInTheDocument();
  });
});

describe('The payment partner (acquirer) in Portuguese', () => {
  const serve = (test: Record<string, unknown> = {}, mbway: object = MBWAY) =>
    mockStaffApi({
      ...as,
      'GET /api/admin/acquirer': { body: acquirerStatus(test, {}) },
      'GET /api/admin/acquirer/mbway': { body: mbway },
    });

  it('translates the cards, banners and buttons; provider names, key prefixes and webhook addresses stay', async () => {
    serve(savedKeys('test'));
    await renderAppIn('/admin/acquirer', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: 'Adquirente' })).toBeInTheDocument();
    expect(await screen.findByText('As chaves nunca são exibidas')).toBeInTheDocument();
    expect(await screen.findByText('Pagamentos com cartão em USD e EUR')).toBeInTheDocument();

    const test = await screen.findByRole('region', { name: 'Chaves de teste da Stripe' });
    expect(within(test).getByText('Configurado')).toBeInTheDocument();
    expect(within(test).getByText('Chave secreta')).toBeInTheDocument();
    expect(within(test).getByText('Chave publicável')).toBeInTheDocument();
    expect(within(test).getByText('Segredo de assinatura do webhook')).toBeInTheDocument();
    expect(within(test).getByText('Conta Stripe')).toBeInTheDocument();
    expect(within(test).getByText(/ por Sam Admin/)).toBeInTheDocument();
    expect(within(test).getByText('Endpoint de webhook a cadastrar no painel da Stripe')).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Copiar o endereço do webhook de teste' })).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Substituir chaves' })).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Remover chaves' })).toBeInTheDocument();
    // data and API terms
    expect(within(test).getByText('sk_test_…a1b2')).toBeInTheDocument();
    expect(within(test).getByText('whsec_…c3d4')).toBeInTheDocument();
    expect(within(test).getByText('acct_1AbCdEf')).toBeInTheDocument();
    expect(within(test).getByText('https://pay.example.test/webhooks/stripe/test')).toBeInTheDocument();

    const live = screen.getByRole('region', { name: 'Chaves de produção da Stripe' });
    expect(within(live).getByText('Não configurado')).toBeInTheDocument();
    expect(within(live).getByText('Pagamentos em produção desativados')).toBeInTheDocument();
    expect(within(live).getByRole('button', { name: 'Configurar chaves' })).toBeInTheDocument();

    const mbway = await screen.findByRole('region', { name: 'Credenciais do MB WAY em produção' });
    expect(within(mbway).getByText('MB WAY em produção desativado')).toBeInTheDocument();
    expect(within(mbway).getByRole('button', { name: 'Copiar o endereço do webhook do MB WAY' })).toBeInTheDocument();
    expect(within(mbway).getByRole('button', { name: 'Configurar credenciais' })).toBeInTheDocument();
  });

  it('the keys dialog is in Portuguese; the key prefixes in its hints are not', async () => {
    serve();
    await renderAppIn('/admin/acquirer', 'pt-BR');
    const live = await screen.findByRole('region', { name: 'Chaves de produção da Stripe' });
    await userEvent.click(within(live).getByRole('button', { name: 'Configurar chaves' }));
    const dialog = await screen.findByRole('dialog', { name: 'Configurar chaves de produção da Stripe' });
    expect(within(dialog).getByText('Chaves de produção movimentam dinheiro real')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Começa com sk_live_ (ou rk_live_ para uma chave restrita que pode consultar o saldo).'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/^Começa com pk_live_\. É pública/)).toBeInTheDocument();
    expect(within(dialog).getByText(/^Começa com whsec_\. Vem do endpoint de webhook/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Chave secreta/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Chave publicável/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Digite LIVE para confirmar/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Código do autenticador/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Salvar chaves' })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar chaves' }));
    expect(await within(dialog).findByText('Digite o código de 6 dígitos do seu app autenticador')).toBeInTheDocument();
  });

  it('the MB WAY credentials dialog keeps the credential field names (Client ID) and translates what surrounds them', async () => {
    serve();
    await renderAppIn('/admin/acquirer', 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Credenciais do MB WAY em produção' });
    await userEvent.click(within(card).getByRole('button', { name: 'Configurar credenciais' }));
    const dialog = await screen.findByRole('dialog', { name: 'Configurar credenciais do MB WAY' });
    expect(within(dialog).getByText('Estas credenciais movimentam dinheiro real')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Client ID/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Chave pública/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Só verificar' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Salvar credenciais' })).toBeInTheDocument();
  });
});
