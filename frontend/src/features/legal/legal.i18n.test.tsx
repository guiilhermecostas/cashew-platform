import { configure, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, unauthorized } from '../../test/helpers';
import { TERMS } from './content/terms';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

describe('the legal pages in Brazilian Portuguese', () => {
  it('the chrome is Portuguese and says plainly that the documents themselves are in English; the document text is untouched', async () => {
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : undefined));
    await renderAppIn('/terms', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: TERMS.title })).toBeInTheDocument(); // the legal text is English
    expect(screen.getByText('Os documentos legais estão disponíveis em inglês.')).toBeInTheDocument();
    expect(screen.getByText(/Última atualização:/)).toHaveTextContent(/de novembro de 2026/);
    expect(within(screen.getByRole('navigation', { name: 'Índice' })).getByText('Conteúdo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Voltar/ })).toBeInTheDocument();
    expect(screen.getByText(/Veja também:/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Política de Privacidade' }).every((a) => a.getAttribute('href') === '/privacy')).toBe(true); // the sentence and the footer
    expect(screen.getAllByRole('link', { name: 'Termos de Serviço' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Last updated:/)).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Table of contents' })).toBeNull();
  });

  it('in English there is no notice about the language', async () => {
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : undefined));
    await renderAppIn('/terms', 'en');
    await screen.findByRole('heading', { level: 1, name: TERMS.title });
    expect(screen.queryByText('Os documentos legais estão disponíveis em inglês.')).toBeNull();
    expect(screen.queryByText('The legal documents are available in English.')).toBeNull();
    expect(screen.getByText(/Last updated:/)).toBeInTheDocument();
  });
});
