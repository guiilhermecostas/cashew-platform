import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { STAFF_PERMISSIONS, closePermissions, type StaffPermission } from '@cashew/shared';
import { mockStaffApi, overview, page, staffInvite, staffMember, staffSession, inFuture, type Routes } from '../../test/admin';
import { renderAppIn } from '../../test/helpers';
import { STAFF_SHARED_TEXTS, staffCatalogueTexts } from './staffSharedTexts';
import pt from '../../i18n/pt-BR/admin/index';

beforeAll(async () => {
  await import('./AdminApp'); // the staff console is a lazy chunk: load it once, before the clock of the first test starts
}, 180_000);
vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const me = (perms: readonly StaffPermission[] = STAFF_PERMISSIONS): Routes => ({
  'GET /api/admin/auth/session': { body: staffSession('admin', { permissions: [...perms], stepUpUntil: inFuture() }) },
});
const sam = staffMember({ id: 'stf_1', email: 'sam@cash.ew', name: 'Sam Reviewer', role: 'admin', permissions: [...STAFF_PERMISSIONS] });
const rita = staffMember({
  id: 'stf_3',
  email: 'rita@cash.ew',
  name: 'Rita Finance',
  role: 'custom',
  permissions: closePermissions(['payments:read', 'fees:read', 'audit:read', 'payouts:read']),
});

describe('Staff console › People in Portuguese', () => {
  it('the team page: headings, headers, buttons and permission labels are Portuguese; names, e-mails and ids are untouched', async () => {
    mockStaffApi({
      ...me(),
      'GET /api/admin/staff': { body: { data: [sam, rita] } },
      'GET /api/admin/staff/invites': { body: { data: [staffInvite()] } },
    });
    await renderAppIn('/admin/team', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Equipe' })).toBeInTheDocument();
    expect(screen.getByText('Quem pode entrar no console da equipe e exatamente o que cada pessoa pode fazer.')).toBeInTheDocument();
    await screen.findByText('Rita Finance');
    const table = screen.getByRole('table', { name: 'Membros da equipe' });
    for (const h of ['Membro', 'Acesso', 'Status', 'Último login', 'Adicionado'])
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(within(table).getByText('Acesso total')).toBeInTheDocument();
    const row = within(table).getByText('Rita Finance').closest('tr')!;
    expect(within(row).getByText('Ver pagamentos')).toBeInTheDocument(); // a permission label from @cashew/shared
    expect(within(row).getByText(/^\+\d+ mais$/)).toBeInTheDocument();
    expect(within(row).getByText('rita@cash.ew')).toBeInTheDocument();
    expect(within(table).getByText('(você)')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Editar o acesso de Rita Finance' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Desativar Rita Finance' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Convidar um membro' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Convites (1)' })).toBeInTheDocument();
    for (const english of ['Staff members', 'Member', 'View payments', 'Edit access', 'Invite a member'])
      expect(screen.queryByText(english)).toBeNull();

    await userEvent.click(screen.getByRole('tab', { name: 'Convites (1)' }));
    const invites = await screen.findByRole('table', { name: 'Convites' });
    expect(within(invites).getByText('Pendente')).toBeInTheDocument();
    expect(within(invites).getByText('rita@cash.ew')).toBeInTheDocument();
    expect(within(invites).getByRole('button', { name: 'Revogar o convite para rita@cash.ew' })).toBeInTheDocument();
  });

  it('the edit-access dialog: presets, areas, descriptions and messages in Portuguese; the typed word stays FULL ACCESS', async () => {
    mockStaffApi({ ...me(), 'GET /api/admin/staff': { body: { data: [sam, rita] } }, 'GET /api/admin/staff/invites': page([]) });
    await renderAppIn('/admin/team', 'pt-BR');
    await userEvent.click(await screen.findByRole('button', { name: 'Editar o acesso de Rita Finance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Editar o acesso de Rita Finance' });
    const presets = within(dialog).getByRole('group', { name: 'Começar por um modelo' });
    for (const name of ['Suporte', 'Financeiro', 'Acesso total', 'Limpar'])
      expect(within(presets).getByRole('button', { name })).toBeInTheDocument();
    expect(within(dialog).getByText(/Pagamentos de todos os lojistas\./)).toBeInTheDocument(); // an area description
    expect(within(dialog).getByText('Veja todos os pagamentos de todos os lojistas.')).toBeInTheDocument(); // a permission description
    expect(within(dialog).getByText(/poderá:/)).toBeInTheDocument();
    await userEvent.click(within(presets).getByRole('button', { name: 'Acesso total' }));
    expect(within(dialog).getByText(/Esta pessoa poderá fazer tudo o que um administrador faz/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Digite FULL ACCESS para confirmar')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar acesso' }));
    expect(await within(dialog).findByText('Digite o código de 6 dígitos do seu app autenticador')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
  });

  it('the overview: tiles, volume card and dates are Portuguese; money keeps its currency code', async () => {
    mockStaffApi({
      ...me(),
      'GET /api/admin/overview': { body: { ...overview, series30d: [] } },
      'GET /api/admin/audit': page([
        { id: 1, ts: '2026-04-03T10:00:00.000Z', type: 'admin.kyc.approved', accountId: null, userId: null, ip: null, meta: {} },
      ]),
    });
    await renderAppIn('/admin/overview', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument();
    expect(await screen.findByText('Verificações aguardando')).toBeInTheDocument();
    expect(screen.getByText('Saques a enviar')).toBeInTheDocument();
    expect(screen.getByText('Lojistas verificados')).toBeInTheDocument();
    expect(await screen.findByText('71% do total')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Volume em produção, últimos 30 dias' })).toBeInTheDocument();
    const volume = await screen.findByRole('table', { name: 'Volume em produção nos últimos 30 dias, por moeda' });
    expect(within(volume).getByRole('columnheader', { name: 'Moeda' })).toBeInTheDocument();
    expect(within(volume).getByRole('columnheader', { name: 'Taxas' })).toBeInTheDocument();
    expect(within(volume).getByText('USD')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Atividade recente' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver todos' })).toHaveAttribute('href', '/admin/audit');
    expect(screen.queryByText('Verifications waiting')).toBeNull();
    expect(screen.queryByText('Recent activity')).toBeNull();
  });

  it('the audit log: filters, headers and the empty state are Portuguese; event types, ids and addresses are data', async () => {
    const m = mockStaffApi({
      ...me(),
      'GET /api/admin/audit': page([
        {
          id: 7,
          ts: '2026-04-03T10:00:00.000Z',
          type: 'admin.kyc.approved',
          accountId: 'acct_merchant_0000001',
          userId: null,
          ip: '203.0.113.9',
          meta: { staffId: 'stf_1' },
        },
      ]),
    });
    await renderAppIn('/admin/audit', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Registro de auditoria' })).toBeInTheDocument();
    expect(await screen.findByText('admin.kyc.approved')).toBeInTheDocument();
    expect(screen.getByText('acct_merchant_0000001')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.9')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Registro de auditoria' });
    for (const h of ['Quando', 'Evento', 'Conta do lojista', 'Endereço IP'])
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ações da equipe' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Filtrar por ID da conta (acct_…)')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Tipo de evento'), 'admin.'); // the value sent to the API is untouched
    await waitFor(() => expect(m.calls.some((c) => c.url.includes('type=admin.'))).toBe(true));
    await userEvent.click(screen.getByText('Ver'));
    expect(screen.getByText(/"staffId": "stf_1"/)).toBeInTheDocument();
  });
});

describe('texts that come from @cashew/shared (staff permissions)', () => {
  it('every label and description of the staff catalogue (permissions, areas, presets) is listed for translation', () => {
    const listed = new Set(STAFF_SHARED_TEXTS);
    const missing = staffCatalogueTexts().filter((x) => !listed.has(x));
    expect(missing, `add these to features/admin/staffSharedTexts.ts and pt-BR/admin/people.ts:\n${missing.join('\n')}`).toEqual([]);
  });

  it('every listed text has a Portuguese translation somewhere in the app (also checked by npm run i18n:check)', async () => {
    const { default: app } = await import('../../i18n/pt-BR/index');
    expect([...new Set(STAFF_SHARED_TEXTS)].filter((x) => !pt[x] && !app[x])).toEqual([]);
  });
});
