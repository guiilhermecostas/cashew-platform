import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargebackDto, ChargebackEventDto } from '@cashew/shared';
import { mockApi, renderAppIn, session } from '../../test/helpers';

/** The Chargebacks screens in Brazilian Portuguese (ADR-0028): texts, formats, plurals, the answer's words, and nothing left in English. */
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const ID = 'cbk_aaaaaaaaaaaaaaaaaaaaaa';
const soon = new Date(Date.now() + 4 * 86_400_000).toISOString();
const cb = (over: Partial<ChargebackDto> = {}): ChargebackDto => ({
  id: ID,
  mode: 'test',
  status: 'needs_response',
  overdue: false,
  reason: 'product_not_received',
  amount: 123_456,
  currency: 'USD',
  source: 'simulation',
  openedAt: '2026-11-10T10:00:00.000Z',
  respondBy: soon,
  resolvedAt: null,
  payment: {
    id: 'pay_1',
    amount: 200_000,
    currency: 'USD',
    method: 'card',
    cardBrand: 'visa',
    customerEmail: 'sam@example.com',
    description: 'Café',
    createdAt: '2026-11-09T09:00:00.000Z',
  },
  response: null,
  ...over,
});
const events: ChargebackEventDto[] = [
  {
    id: 'cbe_1',
    at: '2026-11-10T10:00:00.000Z',
    type: 'opened',
    actor: 'system',
    data: { reason: 'product_not_received', source: 'simulation', amount: 123456 },
  },
  { id: 'cbe_2', at: '2026-11-10T10:00:00.000Z', type: 'funds_debited', actor: 'system', data: { amount: 123456, currency: 'USD' } },
];
const serve = (summary = { needsResponse: 2, overdue: 1, nextRespondBy: soon, underReview: 1, won: 0, lost: 0, total: 3 }, row = cb()) =>
  mockApi((url) => {
    const path = url.split('?')[0]!;
    if (path === '/api/auth/session') return { body: session() };
    if (path === '/api/chargebacks/summary') return { body: summary };
    if (path === '/api/chargebacks') return { body: { data: [row], nextCursor: null } };
    if (path === `/api/chargebacks/${row.id}`) return { body: { chargeback: row, events } };
    return url.startsWith('/api/') ? { body: { data: [], nextCursor: null, totals: [], series: [] } } : undefined;
  });

describe('Chargebacks in Portuguese', () => {
  it('the page, the filters, the summary, the table and the reminder speak Portuguese, with the formats of the language', async () => {
    serve();
    await renderAppIn('/chargebacks', 'pt-BR');
    const table = await screen.findByRole('table', { name: 'Chargebacks' });
    expect((await within(table).findAllByText('Produto não recebido')).length).toBeGreaterThan(0);
    expect(within(table).getByText('Precisa da sua resposta')).toBeInTheDocument();
    expect(within(table).getByText(/US\$\s1\.234,56/)).toBeInTheDocument(); // money in the language of the screen
    for (const header of ['Chargeback', 'Cliente', 'Valor', 'Motivo', 'Status', 'Responder até', 'Pagamento'])
      expect(within(table).getByText(header)).toBeInTheDocument();
    const strip = screen.getByRole('region', { name: 'Resumo dos chargebacks' });
    expect(within(strip).getByText('Em análise')).toBeInTheDocument();
    expect(within(strip).getByText('1 fora do prazo')).toBeInTheDocument();
    expect(screen.getByRole('search', { name: 'Filtrar chargebacks' })).toBeInTheDocument();
    expect(screen.getByLabelText('Valor mínimo')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Somente os que precisam de resposta' })).toBeInTheDocument();
    expect(await screen.findByText('2 chargebacks precisam da sua resposta')).toBeInTheDocument(); // plural of the language
    expect(screen.getByRole('link', { name: 'Responder agora' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chargebacks' })).toBeInTheDocument(); // the menu entry
    for (const gone of ['Needs your response', 'Under review', 'Search chargebacks', 'Needs response only', 'Answer now', 'View payment'])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it('the detail and the answer speak Portuguese: facts, history sentences, the form, the guidance and the confirmation', async () => {
    const user = userEvent.setup();
    serve();
    await renderAppIn(`/chargebacks?id=${ID}`, 'pt-BR');
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(dialog).findByText('O titular do cartão diz que nunca recebeu o produto ou serviço.')).toBeInTheDocument();
    expect(within(dialog).getByText('Um chargeback de teste foi simulado: Produto não recebido.')).toBeInTheDocument();
    expect(within(dialog).getByText(/US\$\s1\.234,56 foi retirado do seu saldo\./)).toBeInTheDocument();
    expect(within(dialog).getByText('Simulado (modo de teste)')).toBeInTheDocument();
    expect(within(dialog).getByText('O pagamento')).toBeInTheDocument();
    expect(within(dialog).getByText('O que ajuda numa contestação')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Enviar resposta' }));
    expect(
      await within(dialog).findByText('Explique por que este chargeback deve ser revertido (pelo menos 20 caracteres)'),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: /Aceitar este chargeback/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Aceitar chargeback' }));
    const confirm = await screen.findByRole('dialog', { name: 'Aceitar este chargeback?' });
    expect(confirm).toHaveTextContent(/O valor de US\$\s1\.234,56 continua debitado do seu saldo/);
    for (const gone of ['Contest this chargeback', 'What helps a contest', 'Send answer', 'The payment'])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it('a decided chargeback, and what the API keeps in English (the codes) stay what they are', async () => {
    serve(
      undefined,
      cb({
        status: 'won',
        resolvedAt: '2026-11-12T10:00:00.000Z',
        response: { kind: 'contest', text: 'Comprovante anexado.', respondedAt: '2026-11-11T12:00:00.000Z', respondedBy: 'Rita' },
      }),
    );
    await renderAppIn(`/chargebacks?id=${ID}`, 'pt-BR');
    const dialog = await screen.findByRole('dialog', { name: 'Chargeback' });
    expect(await within(dialog).findByText('Decidido a seu favor. O valor voltou ao seu saldo.')).toBeInTheDocument();
    expect(within(dialog).getByText('Contestado')).toBeInTheDocument();
    expect(within(dialog).getByText('Comprovante anexado.')).toBeInTheDocument(); // the merchant's own text is theirs: untouched
    expect(within(dialog).getAllByText(ID).length).toBeGreaterThan(0); // an identifier is never translated
  });

  it('the notices the platform raises show in Portuguese in the bell (the server writes English; an unknown notice stays as it is)', async () => {
    const { tServer, setActiveLocale } = await import('../../i18n');
    await setActiveLocale('pt-BR');
    expect(tServer('A payment was disputed')).toBe('Um pagamento foi contestado');
    expect(tServer('Chargeback won')).toBe('Chargeback ganho');
    expect(tServer('A notice nobody translated')).toBe('A notice nobody translated');
  });
});
