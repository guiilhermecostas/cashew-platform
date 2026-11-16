import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, unauthorized } from '../../test/helpers';

beforeAll(async () => {
  await import('./AcceptInvitePage');
}, 180_000);
configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());

const TOKEN = 'k'.repeat(43);
const start = {
  email: 'rita@example.com',
  invitedBy: 'Ada Lovelace',
  label: 'Analyst',
  permissions: ['payments:read', 'balances:read', 'reports:read'],
  expiresAt: '2099-01-01T00:00:00.000Z',
  enrolment: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x', qr: 'data:image/png;base64,iVBORw0KGgo=' },
};
const serve = (startReply: { status?: number; body?: unknown } = { body: start }) =>
  mockApi((url) => {
    if (url === '/api/auth/session') return unauthorized;
    if (url === '/api/auth/team-invite/start') return startReply;
    return undefined;
  });

describe('the invitation page in Portuguese', () => {
  it('says who invited you, the role and what you can do, with the steps and the form in Portuguese', async () => {
    serve();
    await renderAppIn(`/invite#token=${TOKEN}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Entrar na conta' })).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace').tagName).toBe('B');
    expect(screen.getByText('Analista').tagName).toBe('B'); // the server's label "Analyst", translated
    expect(document.body.textContent).toMatch(/Papel: Analista\. Você poderá: Ver pagamentos, Ver saldos, Ver relatórios/);
    expect(screen.getByRole('list', { name: 'Progresso' })).toBeInTheDocument();
    expect(screen.getByText('1. Seus dados')).toHaveAttribute('aria-current', 'step');
    for (const label of [/^Nome/, /^Sobrenome/, /^Telefone/, /^Senha/]) expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Concordo com os Termos de Serviço e a Política de Privacidade/ })).toBeInTheDocument();
    for (const english of ['Join the account', '1. Your details', 'First name']) expect(screen.queryByText(english)).toBeNull();
  });

  it('asks for the authenticator in Portuguese after the details, and the address leaves the bar', async () => {
    serve();
    const user = userEvent.setup();
    const { router } = await renderAppIn(`/invite#token=${TOKEN}`, 'pt-BR');
    await user.type(await screen.findByLabelText(/^Nome/), 'Rita');
    await user.type(screen.getByLabelText(/^Sobrenome/), 'Almeida');
    await user.type(screen.getByLabelText(/^Telefone/), '+1 (415) 555-0134');
    await user.type(screen.getByLabelText(/^Senha/), 'invitee horse battery staple 9');
    await user.click(screen.getByRole('checkbox', { name: /Concordo com os/ }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByText(/Leia o QR code com um app autenticador/)).toBeInTheDocument();
    expect(screen.getByAltText('QR code do seu app autenticador')).toBeInTheDocument();
    expect(screen.getByText('Não consegue ler? Digite esta chave manualmente:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar na conta' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '← Voltar' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.hash).toBe(''));
  });

  it('a link that cannot be used gets one plain answer in Portuguese', async () => {
    serve({ status: 400, body: { error: { code: 'token_invalid', message: 'This invitation link is not valid or has expired.' } } });
    await renderAppIn(`/invite#token=${TOKEN}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Este link de convite não pode ser usado' })).toBeInTheDocument();
    expect(screen.getByText('Peça a quem convidou você que envie um novo convite.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir para o login' })).toBeInTheDocument();
  });
});
