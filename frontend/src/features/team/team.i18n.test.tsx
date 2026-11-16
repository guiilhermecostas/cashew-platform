import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEAM_PERMISSIONS, TEAM_PRESETS } from '@cashew/shared';
import { mockApi, renderAppIn, session } from '../../test/helpers';

// Settings is a lazy chunk with many modules: load it once up front.
beforeAll(async () => {
  await import('../settings/SettingsPage');
}, 180_000);
configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());

const AT = '2026-03-01T10:00:00.000Z';
const analyst = TEAM_PRESETS.find((p) => p.id === 'analyst')!.permissions;
const owner = {
  id: 'usr_owner00000000000001',
  email: 'ada@example.com',
  name: 'Ada Lovelace',
  role: 'owner',
  label: 'Owner',
  permissions: [...TEAM_PERMISSIONS],
  you: true,
  mfaEnabled: true,
  joinedAt: AT,
  lastLoginAt: AT,
};
const rita = {
  id: 'usr_rita000000000000001',
  email: 'rita@example.com',
  name: 'Rita Almeida',
  role: 'member',
  label: 'Analyst',
  permissions: [...analyst],
  you: false,
  mfaEnabled: false,
  joinedAt: AT,
  lastLoginAt: null,
};
const invite = {
  id: 'inv_invite0000000000001',
  email: 'new.dev@example.com',
  permissions: ['payments:read', 'api_keys:manage'],
  role: 'member',
  label: 'Custom',
  status: 'pending',
  invitedBy: 'Ada Lovelace',
  createdAt: AT,
  lastSentAt: AT,
  sendCount: 1,
  expiresAt: '2099-03-04T10:00:00.000Z',
  acceptedAt: null,
};

function open(mfa = true) {
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session({ mfaEnabled: mfa }) };
    if (url === '/api/team')
      return { body: { members: [owner, rita], invites: [invite], limits: { maxMembers: 25, maxPendingInvites: 20 } } };
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });
  return renderAppIn('/settings?tab=team', 'pt-BR');
}

describe('Settings › Team in Portuguese', () => {
  it('the members table: headers, roles (labels come from the server in English and are translated), access chips from the shared catalogue', async () => {
    await open();
    await screen.findByText('Rita Almeida'); // the rows arrive after the table
    const members = screen.getByRole('table', { name: 'Pessoas com acesso' });
    for (const h of ['Pessoa', 'Papel', 'Acesso', 'Duas etapas', 'Último login'])
      expect(within(members).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(within(members).getByText('(você)')).toBeInTheDocument();
    expect(within(members).getByText('Titular')).toBeInTheDocument(); // Owner
    expect(within(members).getByText('Analista')).toBeInTheDocument(); // Analyst
    expect(within(members).getByText('Tudo')).toBeInTheDocument();
    expect(within(members).getByText('Ver pagamentos')).toBeInTheDocument(); // a permission label from @cashew/shared
    expect(within(members).getByText('Nunca')).toBeInTheDocument();
    expect(within(members).getByRole('button', { name: 'Editar o acesso de Rita Almeida' })).toBeInTheDocument();
    expect(within(members).getByRole('button', { name: 'Remover Rita Almeida' })).toBeInTheDocument();
    for (const english of ['People with access', 'Person', 'Owner', 'Everything', 'View payments'])
      expect(screen.queryByText(english)).toBeNull();
  });

  it('the invitations table: status in Portuguese, actions named for the person', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Convites' });
    expect(within(table).getByText('Pendente')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Reenviar o convite para new.dev@example.com' })).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Revogar o convite para new.dev@example.com' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Convidado por' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Expira em' })).toBeInTheDocument();
  });

  it('without two-step verification the tab says so in Portuguese and the actions stay off', async () => {
    await open(false);
    expect(await screen.findByText('Ative primeiro a verificação em duas etapas')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ativar a verificação em duas etapas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Convidar uma pessoa' })).toBeDisabled();
  });

  it('the invitation dialog: roles, areas, permissions, the Sensitive tag, "Includes" and the typed word for full access', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Convidar uma pessoa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Convidar uma pessoa' });
    expect(
      within(dialog).getByText('A pessoa recebe um e-mail com um link para escolher uma senha e configurar um app autenticador.'),
    ).toBeInTheDocument();
    const presets = within(dialog).getByRole('group', { name: 'Começar por um papel' });
    for (const name of ['Analista', 'Suporte', 'Desenvolvedor', 'Financeiro', 'Acesso total', 'Limpar'])
      expect(within(presets).getByRole('button', { name })).toBeInTheDocument();
    // an area and its description, a permission with its description and the Sensitive tag
    expect(within(dialog).getByText(/Ver, criar e reembolsar pagamentos, e responder chargebacks\./)).toBeInTheDocument(); // the description of the area, from the shared catalogue
    expect(within(dialog).getByText('Devolva o dinheiro de um cliente.')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Sensível').length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole('checkbox', { name: /Reembolsar pagamentos/ }));
    expect(within(dialog).getByText(/Inclui: Ver pagamentos\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/poderá:/)).toBeInTheDocument();
    // full access: the banner and the typed word (the word itself is part of the contract and is NOT translated)
    await user.click(within(presets).getByRole('button', { name: 'Acesso total' }));
    expect(within(dialog).getByText(/Esta pessoa poderá fazer tudo na conta, exceto ser a titular/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Digite FULL ACCESS para confirmar/)).toBeInTheDocument();
    // sent empty-handed: every message is in Portuguese
    await user.click(within(presets).getByRole('button', { name: 'Limpar' }));
    await user.click(within(dialog).getByRole('button', { name: 'Enviar convite' }));
    expect(await within(dialog).findByText('Digite o e-mail da pessoa que você quer convidar')).toBeInTheDocument();
    expect(within(dialog).getByText('Escolha pelo menos uma permissão')).toBeInTheDocument();
    expect(within(dialog).getByText('Digite o código de 6 dígitos do seu app autenticador')).toBeInTheDocument();
    expect(within(dialog).queryByText('Choose at least one permission')).toBeNull();
  });

  it('the edit and remove dialogs are in Portuguese, with the names filled in', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Editar o acesso de Rita Almeida' }));
    const edit = await screen.findByRole('dialog', { name: 'Editar o acesso de Rita Almeida' });
    expect(within(edit).getByText('A alteração vale imediatamente, mesmo que a pessoa esteja conectada agora.')).toBeInTheDocument();
    expect(within(edit).getByRole('button', { name: 'Salvar acesso' })).toBeInTheDocument();
    await user.click(within(edit).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Editar o acesso de Rita Almeida' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Remover Rita Almeida' }));
    const remove = await screen.findByRole('dialog', { name: 'Remover Rita Almeida?' });
    expect(within(remove).getByText('Ela perde o acesso imediatamente e é desconectada de todos os dispositivos.')).toBeInTheDocument();
    expect(within(remove).getByText('Chaves e segredos não são revogados')).toBeInTheDocument();
    expect(within(remove).getByRole('button', { name: 'Remover pessoa' })).toBeInTheDocument();
  });
});
