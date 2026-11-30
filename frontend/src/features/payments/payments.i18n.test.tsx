import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAYMENT_METHODS, PAYMENT_STATUSES, type PaymentDto } from '@cashew/shared';
import { setActiveLocale } from '../../i18n';
import { mockApi, renderAppIn, session } from '../../test/helpers';
import { describeRange, filterChips, resultsSummary, validateRange } from './filters';
import { METHOD_LABEL, STATUS_LABEL } from './meta';
import { methodFilterOptions } from './methodFilters';
import { validateTestPaymentAmount } from './validation';

/** The payments screens in Brazilian Portuguese (ADR-0028): texts, formats, plurals, and nothing left in English. */
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 6000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const payment = (over: Partial<PaymentDto> = {}): PaymentDto => ({
  id: 'pay_1',
  mode: 'test',
  amount: 123456,
  currency: 'USD',
  fee: 4000,
  net: 119456,
  status: 'succeeded',
  method: 'card',
  cardBrand: null,
  description: 'Coffee',
  customerEmail: 'sam@example.com',
  failureCode: null,
  createdAt: '2026-01-02T10:00:00.000Z',
  ...over,
});
const serve = (rows: PaymentDto[], extra: Record<string, unknown> = {}) =>
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url.startsWith('/api/payments?')) return { body: { data: rows, nextCursor: null, total: rows.length, ...extra } };
    if (url.startsWith('/api/payments/pay_')) return { body: rows.find((r) => url.includes(r.id)) ?? rows[0] };
    return undefined;
  });
const rows = [
  payment({ id: 'pay_1' }),
  payment({ id: 'pay_2', status: 'failed', method: 'apple_pay', amount: 2500, failureCode: 'card_declined' }),
  payment({ id: 'pay_3', status: 'refunded', method: 'bank_transfer', amount: 9900 }),
];
const nbsp = (s: string) => s.replace(/\s/g, ' ');

describe('Payments in Portuguese', () => {
  it('translates the page, the table, the badges and the methods; money and dates follow the language', async () => {
    serve(rows);
    await renderAppIn('/payments', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: 'Pagamentos' })).toBeInTheDocument();
    expect(screen.getByText('Pagamentos de teste. Nenhum dinheiro real é movimentado.')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Pagamentos' });
    for (const h of ['Valor', 'Status', 'Forma de pagamento', 'Cliente'])
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: /Data/ })).toBeInTheDocument();
    // statuses of a PAYMENT: aprovado / recusado / reembolsado
    expect(within(table).getByText('Aprovado')).toBeInTheDocument();
    expect(within(table).getByText('Recusado')).toBeInTheDocument();
    expect(within(table).getByText('Reembolsado')).toBeInTheDocument();
    // methods
    expect(within(table).getByText('Cartão')).toBeInTheDocument();
    expect(within(table).getByText('Apple Pay')).toBeInTheDocument();
    expect(within(table).getByText('Transferência bancária')).toBeInTheDocument();
    // money and dates
    expect(nbsp(table.textContent!)).toContain('US$ 1.234,56');
    expect(table.textContent).toMatch(/\d{1,2} de jan\.? de 2026/);
    // actions and the count under the table (plural of the language)
    expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar pagamento' })).toBeInTheDocument();
    expect(await screen.findByText('Mostrando 3 pagamentos (todos)')).toBeInTheDocument();
    // nothing of the English UI is left
    for (const english of ['Export CSV', 'Create payment', 'Succeeded', 'Failed', 'Customer', 'Showing 3 payments', 'Search payments'])
      expect(screen.queryByText(english)).not.toBeInTheDocument();
  });

  it('the filters speak Portuguese: labels, options, the quick ranges and the active-filter chips', async () => {
    serve(rows);
    await renderAppIn('/payments?status=failed&currency=EUR&from=2026-01-01&to=2026-01-31', 'pt-BR');
    const form = await screen.findByRole('search', { name: 'Filtrar pagamentos' });
    expect(within(form).getByRole('searchbox', { name: 'Buscar pagamentos' })).toHaveAttribute(
      'placeholder',
      'Busque por e-mail, descrição, valor ou ID',
    );
    const status = within(form).getByRole('combobox', { name: 'Status' });
    expect([...status.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Todos os status',
      'Aprovado',
      'Recusado',
      'Reembolsado',
    ]);
    expect([...within(form).getByRole('combobox', { name: 'Moeda' }).querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Todas as moedas',
      'USD',
      'EUR',
      'BRL',
    ]);
    const methods = [...within(form).getByRole('combobox', { name: 'Forma de pagamento' }).querySelectorAll('option')].map(
      (o) => o.textContent,
    );
    expect(methods[0]).toBe('Todas as formas');
    const quick = within(form).getByRole('group', { name: 'Períodos rápidos' });
    expect(
      within(quick)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Hoje', '7 dias', '30 dias', '90 dias', 'Este mês', 'Limpar']);
    const chips = within(form).getByRole('list', { name: 'Filtros ativos' });
    expect(chips.textContent).toContain('Status: Recusado');
    expect(chips.textContent).toContain('Moeda: EUR');
    expect(chips.textContent).toMatch(/Criado em: .*2026.* – .*2026/);
    expect(within(form).getByRole('button', { name: /^Remover filtro Status: Recusado/ })).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Limpar filtros' })).toBeInTheDocument();
  });

  it('opens a payment: the drawer, its rows and the refund of a test payment are in Portuguese', async () => {
    const user = userEvent.setup();
    serve(rows);
    await renderAppIn('/payments', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: /^Abrir pagamento pay_1, US\$/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Detalhes do pagamento' });
    for (const label of [
      'ID do pagamento',
      'Valor',
      'Taxa',
      'Líquido',
      'Moeda',
      'Forma de pagamento',
      'Cliente',
      'Descrição',
      'Ambiente',
      'Criado em',
    ])
      expect(within(drawer).getByText(label)).toBeInTheDocument();
    expect(within(drawer).getByText('Teste')).toBeInTheDocument(); // the environment
    await user.click(within(drawer).getByRole('button', { name: 'Reembolsar pagamento' }));
    const confirm = await screen
      .findByRole('alertdialog', { name: 'Reembolsar este pagamento?' })
      .catch(() => screen.findByRole('dialog', { name: 'Reembolsar este pagamento?' }));
    expect(nbsp(confirm.textContent!)).toMatch(
      /O valor total de US\$ 1\.234,56 será devolvido ao cliente\. A taxa de processamento de US\$ 40,00 não é reembolsada\. Esta ação não pode ser desfeita\./,
    );
    expect(within(confirm).getByRole('button', { name: /^Reembolsar US\$/ })).toBeInTheDocument();
  });

  it('the create-payment dialog and its validation are in Portuguese', async () => {
    const user = userEvent.setup();
    serve([]);
    await renderAppIn('/payments', 'pt-BR');
    expect(await screen.findByText('Ainda não há pagamentos')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Criar pagamento' })[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Criar pagamento' });
    expect(within(dlg).getByText(/Cria um link de checkout que seu cliente pode pagar\. Modo de teste/)).toBeInTheDocument();
    for (const label of ['Valor', 'Descrição', 'E-mail do cliente'])
      expect(within(dlg).getByLabelText(new RegExp(`^${label}`))).toBeInTheDocument();
    await user.clear(within(dlg).getByLabelText(/^Valor/));
    await user.click(within(dlg).getByRole('button', { name: 'Criar link de pagamento' }));
    expect(await within(dlg).findByText('Informe um valor.')).toBeInTheDocument();
    expect(within(dlg).getByText('Adicionar um pagamento simulado na hora (sem checkout)')).toBeInTheDocument();
  });

  it('an empty search result says so in Portuguese, with the search in quotes', async () => {
    serve([]);
    await renderAppIn('/payments?q=maria', 'pt-BR');
    expect((await screen.findAllByText('Nenhum pagamento corresponde aos filtros')).length).toBeGreaterThan(0); // the empty state and the live region
    expect(screen.getByText(/Nada encontrado para “maria”\./)).toBeInTheDocument();
  });
});

describe('texts built by the payments helpers', () => {
  it('counts use the plural of the language: "1 pagamento", "0 pagamento" (like 1), "2 pagamentos"', async () => {
    await setActiveLocale('pt-BR');
    expect(resultsSummary({ shown: 1, hasMore: false, filtered: false })).toBe('Mostrando 1 pagamento (todos)');
    expect(resultsSummary({ shown: 0, hasMore: false, filtered: false })).toBe('Mostrando 0 pagamento (todos)');
    expect(resultsSummary({ shown: 1234, hasMore: false, filtered: true })).toBe('Mostrando 1.234 pagamentos que correspondem aos filtros');
    expect(resultsSummary({ shown: 25, total: 1000, capped: true, hasMore: true, filtered: false })).toBe(
      'Mostrando 25 de 1.000+ pagamentos',
    );
    expect(resultsSummary({ shown: 25, total: 143, hasMore: true, filtered: true })).toBe(
      'Mostrando 25 de 143 pagamentos que correspondem aos filtros',
    );
    expect(resultsSummary({ shown: 25, hasMore: true, filtered: false })).toBe('Mostrando 25 pagamentos');
  });

  it('ranges, chips and validation messages', async () => {
    await setActiveLocale('pt-BR');
    expect(describeRange({ from: '2026-11-01' })).toMatch(/^a partir de /);
    expect(describeRange({ to: '2026-11-12' })).toMatch(/^até /);
    expect(validateRange('2026-01-02', '2026-01-01')).toBe('A data inicial deve ser igual ou anterior à data final');
    expect(validateRange('2026-02-31', undefined)).toBe('Informe uma data válida');
    expect(validateRange('2026-01-01', '2027-01-02')).toBe('Escolha um período de no máximo 366 dias');
    expect(filterChips({ q: 'maria', status: 'refunded', method: 'google_pay' }).map((c) => c.label)).toEqual([
      'Busca: “maria”',
      'Status: Reembolsado',
      'Forma: Google Pay',
    ]);
    expect(validateTestPaymentAmount('')).toEqual({ ok: false, message: 'Informe um valor.' });
    expect(validateTestPaymentAmount('0.10')).toEqual({ ok: false, message: 'O mínimo é 0.50.' });
  });

  it('every payment status and every method has a name in each language, and the filter list keeps its order', async () => {
    for (const s of PAYMENT_STATUSES) expect(STATUS_LABEL(s).length).toBeGreaterThan(2);
    expect(Object.keys(METHOD_LABEL).sort()).toEqual([...PAYMENT_METHODS].sort());
    const en = methodFilterOptions().map((o) => o.label);
    await setActiveLocale('pt-BR');
    const pt = methodFilterOptions().map((o) => o.label);
    expect(pt).toHaveLength(en.length);
    expect(pt[0]).toBe('Todas as formas');
    expect(STATUS_LABEL('succeeded')).toBe('Aprovado');
    expect(METHOD_LABEL.card).toBe('Cartão');
  });
});
