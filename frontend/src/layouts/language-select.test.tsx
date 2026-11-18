import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, renderAppIn, unauthorized } from '../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const signedOut = () => mockApi((url) => (url.startsWith('/api/auth/session') ? unauthorized : undefined));

describe('the language picker of the pages without the account menu', () => {
  it('sits on the sign-in page, offers both languages named in their own language, and switches the page and the saved choice', async () => {
    const user = userEvent.setup();
    signedOut();
    renderApp('/login');
    const picker = await screen.findByRole('combobox', { name: 'Language' });
    expect(picker).toHaveValue('en');
    const options = within(picker).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['EN · English', 'PT-BR · Português (Brasil)']);
    expect(options[1]).toHaveAttribute('lang', 'pt-BR');
    expect(within(screen.getByRole('navigation', { name: 'Legal' })).getByText('Terms')).toBeInTheDocument();

    await user.selectOptions(picker, 'pt-BR');
    expect(await screen.findByRole('navigation', { name: 'Jurídico' })).toBeInTheDocument();
    expect(screen.getByText('Termos')).toBeInTheDocument();
    expect(screen.getByText('Privacidade')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Idioma' })).toHaveValue('pt-BR');
    expect(screen.getByRole('heading', { level: 1, name: 'Entrar no Cash.ew' })).toBeInTheDocument(); // the form
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(localStorage.getItem('cw_lang')).toBe('pt-BR');
    expect(screen.queryByRole('heading', { level: 1, name: 'Sign in to Cash.ew' })).toBeNull();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Idioma' }), 'en');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to Cash.ew' })).toBeInTheDocument();
    expect(localStorage.getItem('cw_lang')).toBe('en');
  });

  it('a returning visitor who chose Portuguese gets it from the first screen', async () => {
    signedOut();
    await renderAppIn('/login', 'pt-BR');
    expect(await screen.findByRole('combobox', { name: 'Idioma' })).toHaveValue('pt-BR');
    expect(screen.getByRole('navigation', { name: 'Jurídico' })).toBeInTheDocument();
  });

  it('is also in the footer of the hosted checkout and in the legal pages bar', async () => {
    signedOut();
    await renderAppIn('/pay/cs_demo', 'pt-BR');
    expect(await screen.findByText('Desenvolvido por')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Idioma' })).toBeInTheDocument();
  });
});
