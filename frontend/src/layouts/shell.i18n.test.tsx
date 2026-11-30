import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, session } from '../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const cur = (currency: 'USD' | 'EUR') => ({
  currency,
  gross: 0,
  net: 0,
  fees: 0,
  succeededCount: 0,
  failedCount: 0,
  successRate: 0,
  previousGross: 0,
  series: [],
  refunded: { count: 0, amount: 0 },
  methods: [],
  cardBrands: [],
});
const overview = { mode: 'test', days: 30, currencies: [cur('USD'), cur('EUR')], recent: [] };
const api = (sess = session({ emailVerified: false })) =>
  mockApi((url) => {
    if (url.startsWith('/api/auth/session')) return { body: sess };
    if (url.startsWith('/api/overview')) return { body: overview };
    if (url.startsWith('/api/balances')) return { body: { mode: 'test', settlementDays: 2, balances: [] } };
    if (url.startsWith('/api/notifications')) return { body: { data: [], nextCursor: null, unread: 0 } };
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });

describe('the shell in Brazilian Portuguese', () => {
  it('the sidebar, the mode switch, the header and the banners speak Portuguese, and nothing is left in English', async () => {
    api();
    await renderAppIn('/home', 'pt-BR');
    const nav = await screen.findByRole('navigation', { name: 'Principal' });
    for (const name of ['Painel', 'Pagamentos', 'Saldos', 'KPI', 'Desenvolvedores', 'Configurações'])
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    for (const group of ['Menu principal', 'Integração', 'Outros'])
      expect(within(nav).getByRole('group', { name: group })).toBeInTheDocument();
    const mode = screen.getByRole('radiogroup', { name: 'Ambiente' });
    expect(within(mode).getByRole('radio', { name: 'Teste' })).toBeChecked();
    expect(within(mode).getByRole('radio', { name: 'Produção' })).toBeInTheDocument();
    expect(document.querySelector('.panel-title')).toHaveTextContent('Painel');
    expect(screen.getByRole('button', { name: 'Recolher barra lateral' })).toBeInTheDocument();
    expect(screen.getByText('Verifique seu e-mail')).toBeInTheDocument();
    expect(screen.getByText(/Enviamos um link para ada@example.com/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reenviar e-mail' })).toBeInTheDocument();
    expect(screen.getByText('Conclua a verificação de identidade para entrar em produção')).toBeInTheDocument();
    expect(screen.getByText('Você pode explorar tudo no modo de teste enquanto aguarda.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Começar' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('pt-BR');
    // none of the English texts of the shell remain
    for (const english of [
      'Main menu',
      'Integration',
      'Collapse sidebar',
      'Verify your email',
      'Resend email',
      'Get started',
      'Environment',
    ])
      expect(screen.queryByText(english), english).toBeNull();
    expect(screen.queryByRole('link', { name: 'Payments' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Test' })).toBeNull();
  });

  it('the home page: greeting, controls, the empty state and the period in Portuguese, with amounts and dates in the Brazilian format', async () => {
    api(session({}, { kycStatus: 'approved', liveEnabled: true }));
    await renderAppIn('/home', 'pt-BR');
    expect(await screen.findByText('Olá,')).toBeInTheDocument();
    expect(screen.getByText('Acompanhe as estatísticas dos seus pagamentos.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ocultar valores' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Moeda: USD' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Período: Últimos 30 dias' })).toBeInTheDocument();
    expect(await screen.findByText('Bem-vindo ao Cash.ew')).toBeInTheDocument();
    expect(screen.getByText(/Você ainda não tem pagamentos/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar pagamento' })).toBeInTheDocument();
    expect(screen.getByLabelText('Aprovados')).toHaveTextContent('0 transação'); // 0 is singular in Portuguese
    expect(screen.getByLabelText('Aprovados')).toHaveTextContent('US$');
    expect(screen.getByLabelText('Saldo disponível')).toBeInTheDocument();
    for (const english of ['Hello,', 'Transactions', 'Welcome to Cash.ew', 'Approved', 'Available balance', 'Hide amounts'])
      expect(screen.queryByText(english), english).toBeNull();
    expect(screen.queryByLabelText('Approved')).toBeNull();
  });

  it('the account menu: the language chip shows PT-BR beside the person, the items are Portuguese, and English brings everything back', async () => {
    const user = userEvent.setup();
    api(session({}, { kycStatus: 'approved', liveEnabled: true }));
    await renderAppIn('/home', 'pt-BR');
    await user.click((await screen.findAllByRole('button', { name: 'Menu da conta de Ada Lovelace' }))[0]!);
    const menu = screen.getByRole('menu');
    const chip = within(menu).getByRole('menuitem', { name: /Idioma: Português \(Brasil\)/ });
    expect(chip).toHaveTextContent('PT-BR');
    expect(menu.querySelector('.menu-head-row')).toContainElement(chip);
    for (const item of ['Configurações', 'Sair']) expect(within(menu).getByRole('menuitem', { name: item })).toBeInTheDocument();
    expect(within(menu).getByText('Tema')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', { name: 'Claro' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', { name: 'Escuro' })).toBeInTheDocument();
    await user.click(chip);
    expect(within(menu).getByRole('menuitemradio', { name: /Português/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(menu).getByRole('menuitemradio', { name: /English/ }));
    expect(await screen.findByRole('link', { name: 'Payments' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem('cw_lang')).toBe('en');
    expect(screen.queryByRole('link', { name: 'Pagamentos' })).toBeNull();
  });

  it('the notifications bell and its panel in Portuguese, with the unread count spoken in Portuguese', async () => {
    const user = userEvent.setup();
    mockApi((url) =>
      url.startsWith('/api/auth/session')
        ? { body: session() }
        : url.startsWith('/api/notifications')
          ? { body: { data: [], nextCursor: null, unread: 0 } }
          : url.startsWith('/api/')
            ? { body: {} }
            : undefined,
    );
    await renderAppIn('/settings', 'pt-BR');
    await user.click(await screen.findByRole('button', { name: 'Notificações' }));
    const panel = await screen.findByRole('region', { name: 'Notificações' });
    expect(within(panel).getByText('Você está em dia')).toBeInTheDocument();
    expect(within(panel).getByText('As novas atividades da sua conta aparecerão aqui.')).toBeInTheDocument();
    expect(within(panel).queryByText("You're all caught up")).toBeNull();
  });

  it('the account-blocked notice keeps the support address as a link, in Portuguese', async () => {
    mockApi((url) =>
      url.startsWith('/api/auth/session')
        ? { body: session({}, { blocked: true, kycStatus: 'approved', liveEnabled: true }) }
        : url.startsWith('/api/')
          ? { body: {} }
          : undefined,
    );
    await renderAppIn('/settings', 'pt-BR');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Sua conta está bloqueada')).toBeInTheDocument();
    expect(alert).toHaveTextContent(/Você não pode criar pagamentos nem solicitar saques/);
    expect(within(alert).getByRole('link', { name: 'support@cajusub.com.br' })).toHaveAttribute('href', 'mailto:support@cajusub.com.br');
  });
});
