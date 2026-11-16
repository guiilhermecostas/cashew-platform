import { configure, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, unauthorized } from '../../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const TOKEN = 'usr_' + 'A'.repeat(22) + '.' + 'B'.repeat(22);

describe('/unsubscribe in Brazilian Portuguese', () => {
  it('asks, confirms and reports in Portuguese, and the tab title follows', async () => {
    const user = userEvent.setup();
    mockApi((url) =>
      url.startsWith('/api/auth/session') ? unauthorized : url === '/api/marketing/unsubscribe' ? { body: { ok: true } } : undefined,
    );
    await renderAppIn(`/unsubscribe?token=${TOKEN}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Cancelar o recebimento das novidades do produto?' })).toBeInTheDocument();
    expect(document.title).toBe('Cancelar inscrição · Cash.ew');
    await user.click(screen.getByRole('button', { name: 'Cancelar inscrição' }));
    expect(await screen.findByRole('heading', { name: 'Inscrição cancelada' })).toBeInTheDocument();
    expect(screen.getByText(/Os e-mails da conta e de segurança não são afetados/)).toBeInTheDocument();
    expect(screen.queryByText('You are unsubscribed')).toBeNull();
  });

  it('a broken link says so in Portuguese and offers the way back', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? unauthorized : undefined));
    await renderAppIn('/unsubscribe?token=bad', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Este link não é válido' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/login');
  });
});
