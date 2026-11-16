import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, unauthorized } from '../../test/helpers';

configure({ asyncUtilTimeout: 10000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

/** The sign-in, sign-up and password pages in Brazilian Portuguese: the words of the catalogue are on the screen and the English ones are gone. */
const anonymous = (extra: (url: string, init: RequestInit) => { status?: number; body?: unknown } | undefined = () => undefined) =>
  mockApi((url, init) => (url === '/api/auth/session' ? unauthorized : extra(url, init)));

describe('sign-in in Portuguese', () => {
  it('speaks Portuguese: title, labels, links, button and the validation messages', async () => {
    anonymous();
    await renderAppIn('/login', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Entrar no Cash.ew' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^E-mail/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Senha/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Esqueceu a senha?' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Crie uma conta' })).toBeInTheDocument();
    for (const english of ['Sign in to Cash.ew', 'Forgot password?', 'Create an account', 'Welcome back. Enter your details to continue.'])
      expect(screen.queryByText(english)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText('Digite seu e-mail')).toBeInTheDocument();
    expect(screen.getByText('Digite sua senha')).toBeInTheDocument();
    expect(screen.queryByText('Enter your email address')).toBeNull();
  });

  it('the second step is in Portuguese too, including the recovery code option', async () => {
    anonymous((url) =>
      url === '/api/auth/login'
        ? { body: { status: 'mfa_required', challengeId: 'c'.repeat(43), expiresAt: new Date(Date.now() + 300_000).toISOString() } }
        : undefined,
    );
    await renderAppIn('/login', 'pt-BR');
    await userEvent.type(await screen.findByLabelText(/^E-mail/), 'ada@example.com');
    await userEvent.type(screen.getByLabelText(/^Senha/), 'correct horse battery staple');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('heading', { name: 'Verificação em duas etapas' })).toBeInTheDocument();
    expect(screen.getByText('Abra seu app autenticador e digite o código de 6 dígitos.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Código de autenticação/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Usar um código de recuperação' }));
    expect(screen.getByLabelText(/Código de recuperação/)).toBeInTheDocument();
    expect(screen.getByText('Digite um dos seus códigos de recuperação de uso único.')).toBeInTheDocument();
    expect(screen.queryByText(/backup code/i)).toBeNull();
  });
});

describe('sign-up in Portuguese', () => {
  it('shows the form, the terms with their links, and the password guidance in Portuguese', async () => {
    anonymous();
    await renderAppIn('/signup', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Crie sua conta' })).toBeInTheDocument();
    for (const label of [/^Nome/, /^Sobrenome/, /^E-mail corporativo/, /^Telefone/, /^Senha/])
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    const terms = screen.getByRole('checkbox', { name: /Concordo com os Termos de Serviço e a Política de Privacidade/ });
    expect(terms).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Termos de Serviço' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'Política de Privacidade' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('checkbox', { name: 'Quero receber novidades e ofertas do produto (opcional)' })).not.toBeChecked(); // never pre-ticked
    expect(screen.getByText('Use 12 ou mais caracteres. Uma frase-senha funciona bem.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Senha/), 'abc');
    expect(screen.getByText('Faltam 9 caracteres')).toBeInTheDocument(); // the plural of the language
    expect(screen.queryByText(/more characters needed/)).toBeNull();
    await userEvent.type(screen.getByLabelText(/^Senha/), 'defghijkl');
    await waitFor(() => expect(screen.queryByText(/Faltam/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Criar conta' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Entrar' })).toBeInTheDocument();
  });

  it('asks for the e-mail in Portuguese when the form is sent empty', async () => {
    anonymous();
    await renderAppIn('/signup', 'pt-BR');
    await userEvent.click(await screen.findByRole('button', { name: 'Criar conta' }));
    expect(await screen.findByText('Digite seu e-mail')).toBeInTheDocument();
    expect(screen.queryByText('Enter your email address')).toBeNull();
  });
});

describe('password pages in Portuguese', () => {
  it('forgot password: the form and the confirmation (with the address in bold)', async () => {
    anonymous((url) => (url === '/api/auth/forgot-password' ? { body: { ok: true } } : undefined));
    await renderAppIn('/forgot-password', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Esqueceu sua senha?' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^E-mail/), 'ada@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar link de redefinição' }));
    expect(await screen.findByRole('heading', { name: 'Verifique seu e-mail' })).toBeInTheDocument();
    expect(screen.getByText('ada@example.com').tagName).toBe('B');
    expect(screen.getByRole('button', { name: 'tente outro endereço' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Voltar para o login' })).toBeInTheDocument();
  });

  it('a reset link without a token says so in Portuguese and offers a new one', async () => {
    anonymous();
    await renderAppIn('/reset-password', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Este link de redefinição não é válido' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pedir um novo link' })).toBeInTheDocument();
  });

  it('the e-mail verification page without a token explains it in Portuguese', async () => {
    anonymous();
    await renderAppIn('/verify-email', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Não foi possível verificar seu e-mail' })).toBeInTheDocument();
    expect(screen.getByText('Este link de verificação está incompleto. Abra o link do seu e-mail novamente.')).toBeInTheDocument();
  });
});
