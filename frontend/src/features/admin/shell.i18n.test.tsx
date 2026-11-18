import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderAppIn } from '../../test/helpers';
import { apiError, inFuture, mockStaffApi, staffSession } from '../../test/admin';

beforeAll(async () => {
  await import('./AdminApp'); // the staff console is a lazy chunk: load it once, before the clock of the first test starts
}, 180_000);
vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const signedOut = { 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') };
const challenge = {
  body: { status: 'mfa_required', challengeId: 'c'.repeat(40), expiresAt: new Date(Date.now() + 300_000).toISOString() },
};

describe('staff sign-in in Portuguese', () => {
  it('shows the form, the showcase and the validation in Portuguese, and keeps the brand and data as they are', async () => {
    mockStaffApi(signedOut);
    await renderAppIn('/admin/login', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(screen.getAllByText('Console da equipe').length).toBeGreaterThan(0);
    expect(screen.getByText('Somente equipe autorizada. As tentativas de login são registradas.')).toBeInTheDocument();
    expect(screen.getByText('Um autenticador em cada login')).toBeInTheDocument();
    expect(screen.getByText('Fila de análise')).toBeInTheDocument();
    expect(screen.getByLabelText('E-mail')).toBeInTheDocument();
    expect(screen.getByLabelText('Senha')).toBeInTheDocument();
    expect(document.title).toBe('Entrar · Console da equipe');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByText('Digite sua senha')).toBeInTheDocument();
    for (const english of ['Staff console', 'Review queue', 'Continue', 'Password']) expect(screen.queryByText(english)).toBeNull();
    expect(screen.getAllByText(/Cash/).length).toBeGreaterThan(0);
  });

  it('asks for the authenticator code in Portuguese', async () => {
    mockStaffApi({ ...signedOut, 'POST /api/admin/auth/login': challenge });
    await renderAppIn('/admin/login', 'pt-BR');
    await userEvent.type(await screen.findByLabelText('E-mail'), 'sam@cash.ew');
    await userEvent.type(screen.getByLabelText('Senha'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByRole('heading', { name: 'Verificação em duas etapas' })).toBeInTheDocument();
    expect(screen.getByLabelText('Código do autenticador')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verificar e entrar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '← Voltar para o login' }));
    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
  });
});

describe('staff shell in Portuguese', () => {
  const asReviewer = () =>
    mockStaffApi({
      'GET /api/admin/auth/session': {
        body: staffSession('reviewer', { permissions: ['merchants:read', 'payments:read', 'kyc:review'], stepUpUntil: inFuture() }),
      },
    });

  it('translates the sidebar, the page title, the badges and the account menu, with the person kept as typed', async () => {
    asReviewer();
    await renderAppIn('/admin/audit', 'pt-BR'); // no audit permission: the shell around a "no access" page
    expect(await screen.findByText('Você não tem acesso a esta seção')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Console da equipe' });
    expect(within(nav).getByRole('group', { name: 'Operações' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Lojistas' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Verificações' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Registro de auditoria' })).toBeNull();
    expect(document.querySelector('.panel-title')).toHaveTextContent('Registro de auditoria');
    expect(screen.getByRole('link', { name: 'Início do console da equipe' })).toBeInTheDocument();
    expect(screen.getAllByText('Console da equipe').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Recolher barra lateral' })).toBeInTheDocument();
    for (const english of ['Operations', 'Merchants', 'Audit log', 'Staff console']) expect(screen.queryByText(english)).toBeNull();

    // the avatar menu (header) and the card menu (sidebar) both carry the language switch
    const triggers = screen.getAllByRole('button', { name: 'Menu da conta de Sam Reviewer' });
    expect(triggers).toHaveLength(2);
    await userEvent.click(triggers[1]!);
    expect(await screen.findByText('Sam Reviewer', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText('sam@cash.ew')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Alterar senha' })).toBeInTheDocument();
    expect(screen.getByText('Tema')).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: 'Claro' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Sair' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Idioma: Português (Brasil). Alterar idioma' })).toBeInTheDocument();
  });

  it('switches the whole console to English from the staff menu', async () => {
    asReviewer();
    await renderAppIn('/admin/audit', 'pt-BR');
    const trigger = (await screen.findAllByRole('button', { name: 'Menu da conta de Sam Reviewer' }))[0]!;
    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('menuitem', { name: /Alterar idioma/ }));
    await userEvent.click(await screen.findByText('English'));
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Staff console' })).toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: 'Account menu for Sam Reviewer' })).toHaveLength(2);
  });
});
