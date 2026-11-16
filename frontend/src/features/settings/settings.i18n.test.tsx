import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, session } from '../../test/helpers';

// Settings is a lazy chunk with many modules: load it once up front, so no test pays for it.
beforeAll(async () => {
  await import('./SettingsPage');
}, 180_000);
configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());

const AT = new Date(Date.now() - 2 * 3_600_000).toISOString();
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';

function serve(over: Record<string, unknown> = {}, who = session({ mfaEnabled: false }, { kycStatus: 'approved', liveEnabled: true })) {
  return mockApi((url) => {
    if (url === '/api/auth/session') return { body: who };
    if (url === '/api/account/mfa/status') return { body: { enabled: false, backupCodesRemaining: 0, ...over } };
    if (url === '/api/account/sessions')
      return { body: { data: [{ id: 's1', current: true, ip: '203.0.113.7', userAgent: MAC, createdAt: AT, lastSeenAt: AT }] } };
    if (url === '/api/account/activity')
      return {
        body: {
          data: [
            { id: '1', type: 'login.success', createdAt: AT, ip: '203.0.113.7', userAgent: MAC },
            { id: '2', type: 'payout.created', createdAt: AT, ip: null, userAgent: null },
          ],
        },
      };
    if (url === '/api/account/marketing') return { body: { optIn: false } };
    if (url === '/api/account/pricing')
      return { body: { data: [{ method: 'card', currency: 'USD', installments: 1, percentBps: 290, fixedAmount: 30 }] } };
    if (url === '/api/payout-accounts') return { body: { data: [] } };
    if (url.startsWith('/api/kyc')) return { body: {} };
    return url.startsWith('/api/') ? { body: { data: [] } } : undefined;
  });
}

describe('Settings in Portuguese', () => {
  it('the title, the subtitle and every tab are in Portuguese', async () => {
    serve();
    await renderAppIn('/settings', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Configurações' })).toBeInTheDocument();
    const tabs = within(screen.getByRole('tablist', { name: 'Seções das configurações' }));
    for (const name of ['Perfil', 'Segurança', 'Saques', 'Taxas', 'Atividade']) expect(tabs.getByRole('tab', { name })).toBeInTheDocument();
    expect(
      screen.getByText(
        /Seu perfil, a segurança da sua conta, para onde vão seus saques, quem tem acesso e quanto você paga por pagamento\./,
      ),
    ).toBeInTheDocument();
    for (const english of ['Profile', 'Security', 'Payouts', 'Pricing', 'Activity'])
      expect(screen.queryByRole('tab', { name: english })).toBeNull();
  });

  it('Profile: cards, labels, buttons and the legal links', async () => {
    serve();
    await renderAppIn('/settings', 'pt-BR');
    expect(await screen.findByText('Como nos dirigimos a você e entramos em contato.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Nome/)).toHaveValue('Ada');
    expect(screen.getByLabelText(/^Sobrenome/)).toHaveValue('Lovelace');
    expect(screen.getByRole('button', { name: 'Salvar alterações' })).toBeDisabled();
    expect(screen.getByText('Verificado')).toBeInTheDocument();
    expect(screen.getByText('Para alterar seu endereço de e-mail, fale com o suporte.')).toBeInTheDocument();
    expect(await screen.findByText('Preferências de e-mail')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Termos de Serviço' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Política de Privacidade' })).toBeInTheDocument();
    expect(screen.queryByText('Save changes')).toBeNull();
  });

  it('Security: password, two-step verification and sessions, with the device named in Portuguese', async () => {
    serve();
    await renderAppIn('/settings?tab=security', 'pt-BR');
    expect(await screen.findByText('Alterar sua senha desconecta você de todos os outros lugares.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alterar senha' })).toBeInTheDocument();
    expect(await screen.findByText('Verificação em duas etapas')).toBeInTheDocument();
    expect(await screen.findByText('Proteja sua conta e libere saques em produção')).toBeInTheDocument();
    expect(screen.getByText('Desativada')).toBeInTheDocument();
    expect(await screen.findByText('Sessões ativas')).toBeInTheDocument();
    expect(await screen.findByText(/Chrome no macOS/)).toBeInTheDocument();
    expect(screen.getByText('Este dispositivo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desconectar outros dispositivos' })).toBeDisabled();
    expect(screen.queryByText('Active sessions')).toBeNull();
  });

  it('two-step verification turned on: the backup codes line uses the plural of the language', async () => {
    serve({ enabled: true, backupCodesRemaining: 1 });
    await renderAppIn('/settings?tab=security', 'pt-BR');
    expect(await screen.findByText(/1 código de recuperação não usado restante\./)).toBeInTheDocument();
    expect(screen.getByText('Seus códigos de recuperação estão acabando')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gerar novos códigos' })).toBeInTheDocument();
  });

  it('the dialog that turns it on is in Portuguese, with the password step first', async () => {
    serve();
    await renderAppIn('/settings?tab=security', 'pt-BR');
    await userEvent.click(await screen.findByRole('button', { name: 'Ativar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ativar a verificação em duas etapas' });
    expect(within(dialog).getByText('Primeiro, confirme sua senha.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Continuar' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    expect(await within(dialog).findByText('Digite sua senha')).toBeInTheDocument();
  });

  it('Activity: the events are described in Portuguese (an unknown one falls back to its own name)', async () => {
    serve();
    await renderAppIn('/settings?tab=activity', 'pt-BR');
    expect(await screen.findByText('Atividade de segurança recente')).toBeInTheDocument();
    expect(await screen.findByText('Login realizado')).toBeInTheDocument();
    expect(screen.getByText('Saque solicitado')).toBeInTheDocument();
    expect(screen.getByText('Sem informações do dispositivo')).toBeInTheDocument();
    expect(screen.queryByText('Signed in')).toBeNull();
  });

  it('Pricing and Payouts: headers and empty states in Portuguese', async () => {
    serve();
    await renderAppIn('/settings?tab=pricing', 'pt-BR');
    expect(await screen.findByText('Pagamentos em USD')).toBeInTheDocument();
    expect(screen.getAllByText('Taxa por pagamento aprovado').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Forma de pagamento').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('tab', { name: 'Saques' }));
    expect(await screen.findByText('Carteiras de saque')).toBeInTheDocument();
    expect(await screen.findByText('Nenhuma carteira de saque ainda.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar uma carteira' })).toBeInTheDocument();
  });
});
