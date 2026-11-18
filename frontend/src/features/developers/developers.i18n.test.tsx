import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebhookAttemptDto, WebhookDeliveryDto, WebhookDto } from '@cashew/shared';
import { mockApi, renderAppIn, session } from '../../test/helpers';
import { projectFiles } from './example/project';

vi.setConfig({ testTimeout: 40000 });
configure({ asyncUtilTimeout: 10000 });
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('cw.mode');
});

/** The Developers page in Brazilian Portuguese: the prose is translated; API terms, codes, headers and JSON are exactly what they were. */
const W = '/api/developers/webhooks';
const key = (over = {}) => ({
  id: 'key_1',
  name: 'Server',
  mode: 'test',
  prefix: 'sk_test_',
  last4: 'abcd',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
  ...over,
});
const hook = (over: Partial<WebhookDto> = {}): WebhookDto => ({
  id: 'whk_1',
  url: 'https://hooks.example.com/cashew',
  mode: 'test',
  events: ['payment.succeeded', 'payout.paid'],
  enabled: true,
  disabledReason: null,
  consecutiveFailures: 0,
  retry: { maxAttempts: 8, delaySeconds: null },
  previousSecretExpiresAt: null,
  lastDelivery: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
const delivery = (over: Partial<WebhookDeliveryDto> = {}): WebhookDeliveryDto => ({
  id: 'dlv_1',
  eventId: 'evt_aaaaaaaaaaaaaaaaaaaaaa',
  eventType: 'payment.succeeded',
  status: 'failed',
  attempt: 2,
  maxAttempts: 3,
  nextAttemptAt: null,
  responseStatus: 500,
  durationMs: 80,
  error: 'http_error',
  createdAt: '2026-11-01T10:00:00.000Z',
  lastAttemptAt: '2026-11-01T10:00:31.000Z',
  deliveredAt: null,
  ...over,
});
const attempt = (over: Partial<WebhookAttemptDto> = {}): WebhookAttemptDto => ({
  id: 'att_1',
  attempt: 1,
  at: '2026-11-01T10:00:01.000Z',
  responseStatus: 500,
  durationMs: 80,
  error: 'http_error',
  response: { contentType: 'text/html', location: null, body: 'Server exploded', truncated: false },
  ...over,
});
const detail = (attempts: WebhookAttemptDto[], d: Partial<WebhookDeliveryDto> = {}) => ({
  delivery: delivery(d),
  request: {
    method: 'POST',
    url: 'https://hooks.example.com/cashew',
    headers: {
      'Content-Type': 'application/json',
      'Cash.ew-Event-Type': 'payment.succeeded',
      'Cash.ew-Signature': 't=<timestamp>,v1=<signature>',
    },
    body: { id: 'evt_aaaaaaaaaaaaaaaaaaaaaa', type: 'payment.succeeded' },
  },
  attempts,
});

const api = (h: WebhookDto = hook(), extra: (url: string, init: RequestInit) => { body: unknown } | undefined = () => undefined) =>
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
    const r = extra(url, init);
    if (r) return r as { body: unknown };
    if (url === '/api/developers/keys')
      return { body: { data: [key(), key({ id: 'key_2', name: 'Old', last4: 'wxyz', revokedAt: '2026-02-01T00:00:00.000Z' })] } };
    if (url.startsWith(W)) return { body: { data: [h] } };
    return undefined;
  });

describe('Developers in Portuguese: API keys', () => {
  it('translates the page, the tabs, the table and the quickstart; the keys, the mode values and /v1 stay as they are', async () => {
    api();
    await renderAppIn('/developers', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Desenvolvedores' })).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: 'Seções para desenvolvedores' });
    for (const name of ['Chaves de API', 'Webhooks', 'Documentação', 'Projeto de exemplo'])
      expect(within(tabs).getByRole('tab', { name })).toBeInTheDocument();
    for (const h of ['Nome', 'Modo', 'Chave', 'Criada em', 'Último uso', 'Status'])
      expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(await screen.findByText('sk_test_••••abcd')).toBeInTheDocument(); // the key is data
    expect(within(screen.getByRole('table')).getAllByText('Teste')).toHaveLength(2); // the badge says Teste; the key above still says sk_test_
    expect(screen.getByText('Ativa')).toBeInTheDocument();
    expect(screen.getByText(/Revogada em/)).toBeInTheDocument();
    expect(screen.getByText('1 de 10 chaves ativas em uso.', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revogar Server' })).toBeInTheDocument();
    // quickstart: prose translated, the code span and the curl sample untouched
    expect(screen.getByText('Início rápido')).toBeInTheDocument();
    const para = screen.getByText(/A autenticação por chave funciona nos endpoints/);
    expect(para.querySelector('code')?.textContent).toBe('/v1');
    expect(para.querySelector('b')?.textContent).toBe('teste');
    expect(para.querySelector('a')).toHaveAttribute('href', '/developers?tab=docs');
    expect(document.body.textContent).toContain('curl -X POST "$CASHEW_API/v1/payment-sessions"');
    // nothing is left in English
    for (const gone of ['API keys', 'Create key', 'Last used', 'Quickstart', 'Documentation', 'Example project'])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it('the create-key dialog speaks Portuguese and says the mode in a sentence in lower case', async () => {
    const user = userEvent.setup();
    api();
    await renderAppIn('/developers', 'pt-BR');
    await user.click((await screen.findAllByRole('button', { name: 'Criar chave' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Criar chave de API' });
    expect(within(dlg).getByText(/Esta chave será criada no modo teste\./)).toBeInTheDocument();
    expect(within(dlg).getByLabelText('Nome da chave')).toBeInTheDocument();
    expect(within(dlg).getByPlaceholderText('ex.: Servidor de produção')).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Criar chave' })); // no name: the field says so, in Portuguese
    expect(await within(dlg).findByText('Dê um nome à chave para reconhecê-la depois')).toBeInTheDocument();
  });
});

describe('Developers in Portuguese: webhooks', () => {
  it('translates the card; the event names, the URL and the HTTP codes are untouched', async () => {
    api(hook({ lastDelivery: { status: 'failed', eventType: 'payment.succeeded', responseStatus: 500, at: '2026-11-01T10:00:00.000Z' } }));
    await renderAppIn('/developers?tab=webhooks', 'pt-BR');
    expect(await screen.findByText('Novas tentativas: 8 tentativas, progressivo')).toBeInTheDocument();
    const card = screen.getByTestId('webhook-endpoint');
    expect(within(card).getByText('https://hooks.example.com/cashew')).toBeInTheDocument();
    const events = within(card).getByRole('list', { name: 'Eventos assinados' });
    expect(
      within(events)
        .getAllByRole('listitem')
        .map((e) => e.textContent),
    ).toEqual(['payment.succeeded', 'payout.paid']);
    expect(within(card).getByText('Ativo')).toBeInTheDocument();
    expect(within(card).getByText(/Última entrega: falhou · HTTP 500/)).toBeInTheDocument();
    for (const name of [
      /Enviar evento de teste para hooks\.example\.com/,
      /Configurações de novas tentativas de/,
      /Rotacionar o segredo de assinatura de/,
      /Excluir endpoint hooks\.example\.com/,
    ])
      expect(within(card).getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByText(/Estes são seus endpoints do modo/)).toBeInTheDocument();
    expect(screen.getByText('teste', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar endpoint' })).toBeInTheDocument();
    for (const gone of ['Add endpoint', 'Roll secret', 'Delivery log', 'Retry settings'])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it('the retry dialog explains the policy in Portuguese, from the same numbers', async () => {
    const user = userEvent.setup();
    api();
    await renderAppIn('/developers?tab=webhooks', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: /Configurações de novas tentativas de/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Configurações de novas tentativas' });
    expect(within(dlg).getByText('O que acontece quando seu endpoint não responde com um 2xx.')).toBeInTheDocument();
    expect(within(dlg).getByTestId('retry-summary')).toHaveTextContent(
      'Se uma entrega falhar, tentamos de novo após 1 minuto, depois 5 minutos, depois 30 minutos e assim por diante, com até 8 tentativas no total.',
    );
    const wait = within(dlg).getByLabelText('Espera entre tentativas') as HTMLSelectElement;
    expect([...wait.options].map((o) => o.text)).toEqual([
      'Progressiva (1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h)',
      '30 segundos, sempre',
      '1 minuto, sempre',
      '5 minutos, sempre',
      '15 minutos, sempre',
      '1 hora, sempre',
    ]);
    expect([...wait.options].map((o) => o.value)).toEqual(['progressive', '30', '60', '300', '900', '3600']); // the values sent to the API
    await user.selectOptions(wait, '30');
    await user.selectOptions(within(dlg).getByLabelText('Tentativas'), '3');
    expect(within(dlg).getByTestId('retry-summary')).toHaveTextContent(
      'Se uma entrega falhar, tentamos de novo após 30 segundos, com até 3 tentativas no total.',
    );
    expect(within(dlg).getByText(/Uma espera fixa nunca é menor que 30 segundos\./)).toBeInTheDocument();
    await user.selectOptions(within(dlg).getByLabelText('Tentativas'), '1');
    expect(within(dlg).getByTestId('retry-summary')).toHaveTextContent(
      'Uma entrega com falha não é tentada de novo: 1 tentativa no total.',
    );
    expect(within(dlg).getByRole('button', { name: 'Salvar' })).toBeEnabled();
  });

  it('the test-event dialog: the connection test in Portuguese, the samples named by their API event names, "simulated" stays code', async () => {
    const user = userEvent.setup();
    const m = api(hook(), (url, init) =>
      url === `${W}/whk_1/test` && init.method === 'POST'
        ? { body: { delivery: delivery({ status: 'delivered', error: null, responseStatus: 200 }) } }
        : undefined,
    );
    await renderAppIn('/developers?tab=webhooks', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: /Enviar evento de teste para/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Enviar um evento de teste' });
    expect(within(dlg).getByRole('radio', { name: /Teste de conexão/ })).toBeChecked();
    expect(
      within(dlg)
        .getAllByRole('radio')
        .map((r) => (r as HTMLInputElement).value),
    ).toEqual(['webhook.test', 'payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed']);
    expect(
      within(dlg).getByRole('radio', { name: /payout\.paid.*Exemplo do evento que você recebe quando um saque é pago\./ }),
    ).toBeInTheDocument();
    const note = within(dlg).getByText(/Eventos de exemplo trazem/);
    expect(note.querySelector('code')?.textContent).toBe('"simulated": true');
    await user.click(within(dlg).getByRole('radio', { name: /payment\.refunded/ }));
    await user.click(within(dlg).getByRole('button', { name: 'Enviar evento de teste' }));
    await waitFor(() => expect(m.calls.find((c) => c.url === `${W}/whk_1/test`)!.body).toEqual({ type: 'payment.refunded' })); // the API value is never translated
  });

  it('a live endpoint says why it only gets the connection test', async () => {
    localStorage.setItem('cw.mode', 'live');
    const user = userEvent.setup();
    api(hook({ mode: 'live' }));
    await renderAppIn('/developers?tab=webhooks', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: /Enviar evento de teste para/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Enviar um evento de teste' });
    expect(within(dlg).getAllByRole('radio')).toHaveLength(1);
    expect(within(dlg).getByText(/apenas a endpoints de teste/)).toBeInTheDocument();
  });

  it('the log: filters, status words and the next attempt in Portuguese; event names and statuses sent to the API untouched', async () => {
    const user = userEvent.setup();
    const m = api(hook(), (url) =>
      url.startsWith(`${W}/whk_1/deliveries`)
        ? {
            body: {
              data: [
                delivery({ id: 'dlv_1' }),
                delivery({
                  id: 'dlv_2',
                  status: 'scheduled',
                  attempt: 1,
                  nextAttemptAt: new Date(Date.now() + 90_000).toISOString(),
                  error: 'timeout',
                  responseStatus: null,
                }),
              ],
              nextCursor: null,
            },
          }
        : undefined,
    );
    await renderAppIn('/developers?tab=webhooks', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: 'Log de entregas' }));
    const status = (await screen.findByLabelText('Status')) as HTMLSelectElement;
    expect([...status.options].map((o) => [o.value, o.text])).toEqual([
      ['', 'Todos os status'],
      ['delivered', 'Entregue'],
      ['failed', 'Falhou'],
      ['scheduled', 'Em nova tentativa ou aguardando'],
    ]);
    const type = screen.getByLabelText('Tipo de evento') as HTMLSelectElement;
    expect(type.options[0]!.text).toBe('Todos os tipos de evento');
    expect([...type.options].slice(1).map((o) => o.text)).toEqual([
      'payment.succeeded',
      'payment.failed',
      'payment.refunded',
      'payout.paid',
      'payout.failed',
      'webhook.test',
    ]);
    expect(await screen.findByText('Falhou', { selector: '.badge, [class*="badge"]' })).toBeInTheDocument();
    expect(screen.getByText('Em nova tentativa')).toBeInTheDocument();
    expect(screen.getByText('Tentativa 2 de 3')).toBeInTheDocument();
    expect(screen.getByText(/Próxima tentativa em/)).toBeInTheDocument();
    expect(screen.getByText('Tempo esgotado')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Ver requisição e resposta' })).toHaveLength(2);
    await user.selectOptions(status, 'failed');
    await waitFor(() => expect(m.calls.some((c) => c.url.includes('/deliveries') && c.url.includes('status=failed'))).toBe(true));
  });

  it('the eye: a hostile answer is still plain text; the headers, the JSON and the HTTP codes are exactly what they were', async () => {
    const user = userEvent.setup();
    const HOSTILE = '<script>alert(1)</script><img src=x onerror="alert(2)"> https://evil.example/phish';
    api(hook(), (url) => {
      if (url === `${W}/whk_1/deliveries/dlv_1`)
        return {
          body: detail([
            attempt({ response: { contentType: 'text/html', location: 'http://example.com/x', body: HOSTILE, truncated: true } }),
            attempt({ id: 'att_2', attempt: 2, responseStatus: null, error: 'timeout', response: null }),
          ]),
        };
      if (url.startsWith(`${W}/whk_1/deliveries`)) return { body: { data: [delivery()], nextCursor: null } };
      return undefined;
    });
    await renderAppIn('/developers?tab=webhooks', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: 'Log de entregas' }));
    await user.click(await screen.findByRole('button', { name: 'Ver requisição e resposta' }));
    const dlg = await screen.findByRole('dialog', { name: 'Detalhes da entrega' });
    expect(await within(dlg).findByText('Tentativa 1')).toBeInTheDocument();
    expect(within(dlg).getByText('Tentativa 2')).toBeInTheDocument();
    expect(within(dlg).getAllByText('Falhou').length).toBeGreaterThan(0);
    expect(within(dlg).getByText('Resposta do seu servidor (exibida como texto simples)')).toBeInTheDocument();
    expect(within(dlg).getByText(/HTTP 500 · Seu endpoint respondeu com um erro/)).toBeInTheDocument();
    expect(within(dlg).getByText('Seu servidor não respondeu.')).toBeInTheDocument();
    expect(within(dlg).getByText('(truncado)')).toBeInTheDocument();
    // the answer of the server: text, byte for byte, nothing created from it
    const body = within(dlg).getByLabelText('Corpo da resposta da tentativa 1');
    expect(body.textContent).toBe(HOSTILE);
    expect(dlg.querySelector('script')).toBeNull();
    expect(dlg.querySelector('img')).toBeNull();
    expect(within(dlg).queryByRole('link', { name: /evil/ })).not.toBeInTheDocument();
    // API terms: header names, the signature's shape, the JSON, the URL, the verb
    const headers = within(dlg).getByLabelText('Cabeçalhos da requisição');
    for (const h of ['Content-Type', 'Cash.ew-Event-Type', 'Cash.ew-Signature', 't=<timestamp>,v1=<signature>'])
      expect(headers).toHaveTextContent(h);
    expect(within(dlg).getByText('POST')).toBeInTheDocument();
    expect(within(dlg).getAllByText('Location').length).toBeGreaterThan(0);
    expect(JSON.parse(within(dlg).getByLabelText('JSON do payload do evento').textContent!)).toEqual({
      id: 'evt_aaaaaaaaaaaaaaaaaaaaaa',
      type: 'payment.succeeded',
    });
    expect(within(dlg).getByRole('button', { name: 'Copiar payload' })).toBeInTheDocument();
    expect(within(dlg).queryByText('Request headers')).not.toBeInTheDocument();
  });
});

describe('Developers in Portuguese: the example project', () => {
  it("translates the explanations; file names, code spans, the flow's endpoints and the source of every file are untouched", async () => {
    api();
    await renderAppIn('/developers?tab=example', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Projetos de exemplo: lojas que recebem pagamentos' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Baixar projeto \(\.zip\)/ })).toBeInTheDocument();
    expect(screen.getByText(/arquivos · montado no seu navegador/)).toBeInTheDocument();
    expect(screen.getByText('Execute em 4 passos')).toBeInTheDocument();
    expect(screen.getByText('Por que existe um arquivo de servidor')).toBeInTheDocument();
    // the steps: prose in Portuguese, file names and commands as they are
    const step = screen.getByText(/Descompacte o projeto e adicione sua chave\./).closest('li')!;
    expect(step.textContent).toContain('cp .env.example .env');
    expect(step.textContent).toContain('# open .env and paste your test key after CASHEW_SECRET_KEY='); // a code sample: not translated
    const shop = screen.getByText(/Abra a loja e pague\./).closest('p')!;
    expect(within(shop).getByRole('link', { name: 'http://localhost:3000' })).toHaveAttribute('href', 'http://localhost:3000');
    expect(shop.querySelector('code')?.textContent).toBe('4242 4242 4242 4242');
    expect(within(shop).getByRole('link', { name: 'Modo de teste e cartões de teste' })).toHaveAttribute(
      'href',
      '/developers?tab=docs&doc=test-mode',
    );
    // how it works: the actors are words, the calls are API terms
    expect(screen.getByText('Fluxo do projeto de exemplo', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/O navegador pede ao servidor de exemplo/)).toBeInTheDocument();
    const how = screen.getByText(/consulta o preço no próprio catálogo/).closest('li')!;
    expect([...how.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['server.js', 'Idempotency-Key', 'checkoutUrl']);
    // the files: purposes translated, the SOURCE (code) exactly as it is
    expect(screen.getByText(/Servidor Node\.js \(sem dependências\)\./)).toBeInTheDocument();
    const server = projectFiles(window.location.origin).find((f) => f.path === 'server.js')!;
    const pre = screen.getByLabelText('Código-fonte de server.js');
    expect(pre.textContent).toBe(server.content);
    expect(screen.getByRole('navigation', { name: 'Arquivos do projeto' })).toBeInTheDocument();
    for (const gone of ['Example projects: shops that take payments', 'Run it in 4 steps', 'Project files'])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it('translates the switcher, the three checkouts and the "Try this checkout" card; the request and the test numbers stay as they are', async () => {
    const user = userEvent.setup();
    api();
    await renderAppIn('/developers?tab=example&checkout=mbway', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Projetos de exemplo: lojas que recebem pagamentos' })).toBeInTheDocument();
    const switcher = screen.getByRole('radiogroup', { name: 'Checkout de exemplo' });
    expect(
      within(switcher)
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Cartão', 'Cartão, Apple Pay e Google Pay', 'MB WAY']);
    expect(screen.getByText(/O IVA português de 23% é somado ao preço/)).toBeInTheDocument();
    const card = screen.getByRole('region', { name: 'Experimente este checkout em modo de teste' });
    expect(within(card).getByRole('button', { name: 'Abrir o checkout de teste' })).toBeEnabled();
    expect(card.querySelector('pre code')!.textContent).toContain('"paymentMethod": "mbway"'); // API terms are not translated
    expect(within(card).getByText('910000001')).toBeInTheDocument();
    expect(card.textContent).toMatch(/14,76/); // the money follows the language
    await user.click(within(switcher).getByRole('radio', { name: 'Cartão, Apple Pay e Google Pay' }));
    expect(screen.getByText(/nenhum código extra é necessário/)).toBeInTheDocument();
    expect(within(card).getByText(/botão Apple Pay acima do formulário do cartão/)).toBeInTheDocument();
    for (const gone of ['Try this checkout in test mode', 'What you will see', 'Example checkout'])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });
});
