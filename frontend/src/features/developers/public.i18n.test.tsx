import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The public documentation in Portuguese: translated, and still no API call (every fetch would be an "Unhandled fetch" in `calls`). */
beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState({}, '', '/docs'); // the session probe is skipped on this address
});
afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('/docs in Portuguese', () => {
  it('translates the shell, the tabs and the example project, makes no API call, and titles the page', async () => {
    const api = mockApi(() => undefined);
    await renderAppIn('/docs?tab=example', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 2, name: 'Projetos de exemplo: lojas que recebem pagamentos' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Documentação' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Termos de Serviço' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('tablist', { name: 'Seções da documentação' }))
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Documentação', 'Projeto de exemplo']);
    expect(screen.getByRole('radiogroup', { name: 'Checkout de exemplo' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Entre para experimentar em modo de teste' })).toHaveAttribute(
      'href',
      expect.stringContaining('/login?next='),
    );
    expect(screen.getByRole('region', { name: 'Experimente este checkout em modo de teste' })).toBeInTheDocument();
    expect(document.title).toBe('Projeto de exemplo · Documentação · Cash.ew');
    expect(api.calls).toEqual([]);
  });

  it('switches the language of the page with the picker, with no API call', async () => {
    const user = userEvent.setup();
    const api = mockApi(() => undefined);
    await renderAppIn('/docs', 'en');
    await screen.findByRole('article', { name: 'API documentation' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: 'Documentação' })).toBeInTheDocument();
    expect(await screen.findByRole('article', { name: 'Documentação da API' })).toBeInTheDocument();
    expect(screen.getByText(/Os trechos são para o/)).toHaveTextContent('As chaves de produção são criadas no painel');
    expect(api.calls).toEqual([]);
  });
});
