import { configure, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, memberSession, renderAppIn, unauthorized } from '../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

describe('the plain pages in Brazilian Portuguese', () => {
  it('the page that does not exist: heading, text, button and the tab title', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? unauthorized : undefined));
    await renderAppIn('/there-is-nothing-here', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Não encontramos essa página' })).toBeInTheDocument();
    expect(screen.getByText('O link pode estar quebrado ou a página pode ter mudado de lugar.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao Cash.ew' })).toBeInTheDocument();
    expect(document.title).toBe('Página não encontrada · Cash.ew');
    expect(screen.queryByText("We can't find that page")).toBeNull();
  });

  it('a page the role does not include says so in Portuguese, naming what is missing', async () => {
    mockApi((url) =>
      url.startsWith('/api/auth/session') ? { body: memberSession(['payments:read']) } : url.startsWith('/api/') ? { body: {} } : undefined,
    );
    await renderAppIn('/developers', 'pt-BR');
    expect(await screen.findByText('Você não tem acesso a esta página')).toBeInTheDocument();
    expect(
      screen.getByText('Sua função não inclui as ferramentas para desenvolvedores. Peça ao titular da conta se precisar.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('You do not have access to this page')).toBeNull();
  });

  it('the pages of the other gated areas name them in Portuguese too', async () => {
    mockApi((url) =>
      url.startsWith('/api/auth/session') ? { body: memberSession(['webhooks:read']) } : url.startsWith('/api/') ? { body: {} } : undefined,
    );
    await renderAppIn('/balances', 'pt-BR');
    expect(await screen.findByText('Sua função não inclui saldos. Peça ao titular da conta se precisar.')).toBeInTheDocument();
  });
});
