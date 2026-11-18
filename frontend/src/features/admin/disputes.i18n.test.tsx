import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffPermission } from '@cashew/shared';
import { inFuture, merchant, mockStaffApi, page, staffSession, type Routes } from '../../test/admin';
import { renderAppIn } from '../../test/helpers';

vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const CB_ID = 'cbk_0000000000000001';
const RSV_ID = 'rsv_0000000000000001';
const ACCOUNT = 'acct_merchant_0000001';
const me = (perms: readonly StaffPermission[]): Routes => ({
  'GET /api/admin/auth/session': { body: staffSession('admin', { permissions: [...perms], stepUpUntil: inFuture() }) },
});
/** `US$ 125,00` is written with a no-break space: compare without caring which space it is. */
const sp = (s: string) => s.replace(/\s/g, ' ');

const payment = {
  id: 'pay_0000000000000001',
  amount: 12_500,
  currency: 'USD',
  method: 'card',
  cardBrand: 'visa',
  customerEmail: 'buyer@example.com',
  description: 'Order 1001',
  createdAt: '2026-03-25T10:00:00.000Z',
};
const chargeback = (over: Record<string, unknown> = {}) => ({
  id: CB_ID,
  mode: 'live',
  status: 'needs_response',
  overdue: false,
  reason: 'product_not_received',
  amount: 12_500,
  currency: 'USD',
  source: 'provider',
  openedAt: '2026-04-01T10:00:00.000Z',
  respondBy: '2026-04-08T10:00:00.000Z',
  resolvedAt: null,
  payment,
  response: null,
  accountId: ACCOUNT,
  merchantName: 'Grace Hopper',
  merchantEmail: 'grace@acme.test',
  registeredBy: null,
  ...over,
});
const chargebackDetail = () => ({
  chargeback: chargeback({ reason: 'fraudulent' }),
  payment: { ...payment, fee: 400, net: 12_100, status: 'succeeded' },
  signals: {
    merchant: {
      kycStatus: 'approved',
      payments90d: 40,
      chargebacks90d: 1,
      rateBps: 250,
      disputed90d: [{ currency: 'USD', amount: 12_500 }],
      openNeedingResponse: 1,
      overdue: 0,
    },
    customer: { payments: 3, chargebacks: 2, merchants: 2 },
  },
  events: [
    {
      id: 'cbe_1',
      at: '2026-04-01T10:00:00.000Z',
      type: 'opened',
      actor: 'system',
      data: { reason: 'fraudulent', source: 'provider', amount: 12_500 },
      visibility: 'merchant',
      by: null,
      note: null,
    },
    {
      id: 'cbe_2',
      at: '2026-04-01T10:00:00.000Z',
      type: 'note',
      actor: 'staff',
      data: {},
      visibility: 'staff',
      by: 'Sam Reviewer',
      note: 'Called the provider.',
    },
  ],
});
const reserve = (over: Record<string, unknown> = {}) => ({
  id: RSV_ID,
  accountId: ACCOUNT,
  merchantName: 'Grace Hopper',
  merchantEmail: 'grace@acme.test',
  paymentId: 'pay_0000000000000001',
  currency: 'USD',
  saleAmount: 10_000,
  percentBps: 1000,
  amount: 1000,
  released: 0,
  held: 1000,
  status: 'held',
  createdAt: '2026-04-01T10:00:00.000Z',
  releaseOn: '2099-06-30T10:00:00.000Z',
  locked: false,
  ...over,
});

describe('Staff console › Chargebacks in Portuguese', () => {
  it('the list: headers, filters, statuses and buttons are Portuguese; ids, names, e-mails and codes are untouched', async () => {
    mockStaffApi({
      ...me(['chargebacks:read', 'chargebacks:manage', 'merchants:read']),
      'GET /api/admin/chargebacks': page([
        chargeback(),
        chargeback({
          id: 'cbk_0000000000000002',
          status: 'under_review',
          overdue: true,
          response: { kind: 'contest', text: 'We delivered it.', respondedAt: '2026-04-02T10:00:00.000Z', respondedBy: 'Grace Hopper' },
        }),
      ]),
    });
    await renderAppIn('/admin/chargebacks', 'pt-BR');
    expect(await screen.findByRole('link', { name: `Abrir chargeback ${CB_ID}` })).toHaveAttribute('href', `/admin/chargebacks/${CB_ID}`);
    expect(screen.getAllByRole('link', { name: 'Abrir lojista Grace Hopper' })[0]).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(screen.getByRole('button', { name: 'Registrar um chargeback' })).toBeInTheDocument();
    expect(screen.getByText('Pagamentos contestados pelos clientes', { exact: false })).toBeInTheDocument();
    const table = within(screen.getByRole('table', { name: 'Chargebacks em produção' }));
    for (const h of ['Lojista', 'Cliente', 'Valor', 'Motivo', 'Status', 'Respondido', 'Responder até', 'Origem'])
      expect(table.getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(table.getAllByText('Produto não recebido', { selector: 'td' }).length).toBe(2);
    expect(table.getByText('Precisa de resposta')).toBeInTheDocument();
    expect(table.getByText('Em análise')).toBeInTheDocument();
    expect(table.getByText('Atrasado')).toBeInTheDocument();
    expect(table.getByText('Ainda não')).toBeInTheDocument();
    expect(table.getByText('Sim · Contestado')).toBeInTheDocument();
    expect(table.getAllByText('Provedor').length).toBe(2);
    // the data stays as it came
    expect(table.getAllByText('buyer@example.com').length).toBe(2);
    expect(table.getAllByText('Grace Hopper').length).toBeGreaterThan(0);
    expect(table.getByText(CB_ID)).toBeInTheDocument();
    expect(table.getAllByText('USD').length).toBe(2);
    // filters
    expect(screen.getByLabelText('Buscar chargebacks')).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Todos os status' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Todas as origens' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Respondido ou não' })).toBeInTheDocument();
    expect(screen.getByLabelText('ID da conta do lojista', { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText('Aberto a partir de')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Produção' })).toBeInTheDocument();
    expect(screen.queryByText('Register a chargeback')).toBeNull();
  });

  it('the detail page: banners, cards, timeline and the decision dialog are Portuguese; the rate and the sentences follow the language', async () => {
    mockStaffApi({
      ...me(['chargebacks:read', 'chargebacks:manage', 'merchants:read']),
      [`GET /api/admin/chargebacks/${CB_ID}`]: { body: chargebackDetail() },
    });
    await renderAppIn(`/admin/chargebacks/${CB_ID}`, 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: /^Chargeback de US\$\s125,00$/ })).toBeInTheDocument();
    expect(screen.getByText('Aguardando a resposta do lojista')).toBeInTheDocument();
    expect(screen.getByText('Este cliente já abriu chargebacks antes')).toBeInTheDocument();
    expect(screen.getByText('1 outro chargeback na plataforma e pagamentos para 2 lojistas diferentes.')).toBeInTheDocument();
    for (const h of [
      'Lojista',
      'Indicadores do lojista',
      'Cliente',
      'Pagamento',
      'O chargeback',
      'Resposta do lojista',
      'Linha do tempo',
      'Ações',
    ])
      expect(screen.getAllByRole('heading', { name: h }).length).toBeGreaterThan(0);
    expect(screen.getByText('Taxa de chargeback')).toBeInTheDocument();
    expect(screen.getByText('2,50 %')).toBeInTheDocument(); // the rate in the Portuguese number format
    expect(screen.getByText('Aprovado')).toBeInTheDocument(); // the payment status: the same word as the payment list
    expect(screen.getByText('Ainda sem resposta.')).toBeInTheDocument();
    // the timeline is written in Portuguese; the staff note and the name are data
    expect(
      screen.getByText('Chargeback aberto para US$ 125,00 (fraudulento), informado pelo provedor.', { normalizer: sp }),
    ).toBeInTheDocument();
    expect(screen.getByText('Nota interna de Sam Reviewer.')).toBeInTheDocument();
    expect(screen.getByText('Called the provider.')).toBeInTheDocument();
    expect(screen.getByText('Interna')).toBeInTheDocument();
    // API ids stay as they are
    expect(screen.getByRole('link', { name: ACCOUNT })).toHaveAttribute('href', `/admin/merchants/${ACCOUNT}`);
    expect(screen.getByText(CB_ID)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Registrar a decisão' }));
    const dialog = await screen.findByRole('dialog', { name: 'Registrar a decisão' });
    expect(within(dialog).getByLabelText('Decisão do provedor', { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: /^Ganho: devolver US\$\s125,00 ao lojista$/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: /^Perdido: manter US\$\s125,00 debitado$/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Registrar decisão' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Registrar decisão' }));
    expect(await within(dialog).findByText('Escolha a decisão do provedor')).toBeInTheDocument();
  });
});

describe('Staff console › Reserves in Portuguese', () => {
  it('the list and the detail: headers, badges and buttons are Portuguese; sale ids and merchant names are untouched', async () => {
    mockStaffApi({
      ...me(['reserves:read', 'reserves:manage', 'merchants:read', 'payments:read']),
      'GET /api/admin/reserves': {
        body: {
          data: [reserve(), reserve({ id: 'rsv_0000000000000002', paymentId: 'pay_0000000000000002', locked: true })],
          nextCursor: null,
          totals: [{ currency: 'USD', held: 2000, count: 2 }],
        },
      },
      [`GET /api/admin/reserves/${RSV_ID}`]: {
        body: {
          reserve: reserve({ releaseOn: '2020-01-01T10:00:00.000Z' }),
          payment: {
            id: 'pay_0000000000000001',
            amount: 10_000,
            fee: 320,
            status: 'succeeded',
            method: 'card',
            customerEmail: 'buyer@example.com',
            createdAt: '2026-04-01T10:00:00.000Z',
          },
          events: [
            {
              id: 'rse_1',
              at: '2026-04-01T10:00:00.000Z',
              kind: 'held',
              amount: 1000,
              actor: 'system',
              by: null,
              chargebackId: null,
              note: null,
              reason: null,
            },
            {
              id: 'rse_2',
              at: '2026-04-02T10:00:00.000Z',
              kind: 'released',
              amount: 500,
              actor: 'staff',
              by: 'Sam Reviewer',
              chargebackId: null,
              note: null,
              reason: 'manual',
            },
          ],
        },
      },
    });
    const { router } = await renderAppIn('/admin/reserves', 'pt-BR');
    expect(await screen.findByRole('link', { name: 'Abrir retenção da venda pay_0000000000000001' })).toHaveAttribute(
      'href',
      `/admin/reserves/${RSV_ID}`,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Retenções' })).toBeInTheDocument();
    expect(screen.getByText('2 retenções')).toBeInTheDocument();
    const table = within(screen.getByRole('table', { name: 'Retenções' }));
    for (const h of ['Venda', 'Lojista', 'Valor da venda', 'Percentual', 'Retido', 'Ainda retido', 'Liberado', 'Status', 'Liberação em'])
      expect(table.getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(table.getAllByText('10,00 %').length).toBe(2); // the percentage in the Portuguese number format
    expect(table.getByText('Bloqueada')).toBeInTheDocument();
    expect(table.getAllByText('pay_0000000000000001').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Liberar a retenção da venda pay_0000000000000001' })).toHaveTextContent('Liberar');
    expect(screen.getByLabelText('Buscar retenções')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Aberta ou fechada' })).toBeInTheDocument();

    await router.navigate(`/admin/reserves/${RSV_ID}`);
    expect(await screen.findByRole('heading', { level: 1, name: /^Retenção de US\$\s10,00$/ })).toBeInTheDocument();
    expect(screen.getByText('Passou da data de liberação e continua retido')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Liberar valores retidos' })).toBeInTheDocument();
    expect(screen.getByText('US$ 5,00 foi liberado por Sam Reviewer.', { normalizer: sp })).toBeInTheDocument();
    expect(screen.getByText('US$ 10,00 foi retido da venda.', { normalizer: sp })).toBeInTheDocument();
    expect(screen.getByText('Cartão')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir a página de pagamentos' })).toBeInTheDocument();
  });

  it('the merchant reserve card and the lock dialog: the typed word stays LOCK in Portuguese', async () => {
    mockStaffApi({
      ...me(['reserves:read', 'reserves:manage', 'merchants:read']),
      [`GET /api/admin/merchants/${ACCOUNT}`]: {
        body: {
          ...merchant(),
          kycSubmittedAt: '2026-04-01T09:00:00.000Z',
          kycReviewedAt: '2026-04-02T09:00:00.000Z',
          kycRejectionReason: null,
          blockedBy: null,
          blockReason: null,
          users: [merchant().owner],
          payoutAccounts: [],
          live: [],
          recentPayments: [],
          recentActivity: [],
        },
      },
      [`GET /api/admin/merchants/${ACCOUNT}/reserve`]: {
        body: {
          terms: { percentBps: 1000, holdDays: 30, lockedAt: null, lockReason: null },
          held: [{ currency: 'USD', held: 5000, reserves: 3 }],
          released: [],
        },
      },
    });
    await renderAppIn(`/admin/merchants/${ACCOUNT}`, 'pt-BR');
    expect(await screen.findByText('Condições da retenção')).toBeInTheDocument();
    expect(await screen.findByText('Personalizado')).toBeInTheDocument();
    expect(screen.getByText('30 dias')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver retenções' })).toHaveAttribute('href', `/admin/reserves?accountId=${ACCOUNT}`);
    expect(screen.getByRole('button', { name: 'Editar condições' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Liberar valores retidos' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Bloquear permanentemente' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bloquear esta retenção permanentemente' });
    expect(within(dialog).getByText('Esta ação não pode ser desfeita')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Por que está sendo bloqueada?', { exact: false })).toBeInTheDocument();
    // the word the API requires is the same in every language
    expect(within(dialog).getByLabelText('Digite LOCK para confirmar')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bloquear a retenção permanentemente' }));
    expect(await within(dialog).findByText('Diga o motivo (pelo menos 10 caracteres)')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Digite LOCK para confirmar', { selector: '[id$="-error"], .field-error, span, p' }),
    ).toBeInTheDocument();
  });
});
