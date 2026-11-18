import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderAppIn } from '../../test/helpers';
import { inFuture, mockStaffApi, page, staffSession, type Routes } from '../../test/admin';

// The staff console in Brazilian Portuguese: labels, hints, validation and preview chrome are translated; names, ids, codes and markup stay as they are.
vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
afterEach(() => vi.unstubAllGlobals());

const as = (): Routes => ({ 'GET /api/admin/auth/session': { body: staffSession('admin', { stepUpUntil: inFuture() }) } });
const CID = 'cmp_aaaaaaaaaaaaaaaaaaaa';
const campaign = (over: Record<string, unknown> = {}) => ({
  id: CID,
  name: 'Spring update',
  subject: 'What is new',
  preheader: '',
  body: 'Hello **there**',
  type: 'marketing',
  status: 'draft',
  audience: {},
  scheduledAt: null,
  startedAt: null,
  completedAt: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  createdBy: 'Sam',
  counts: { total: 0, queued: 0, sent: 0, failed: 0, skipped: 0 },
  ...over,
});
const settings = { perSecond: 2, perDay: 500, footerAddress: 'Somewhere 1, Lisbon', sentToday: 12, updatedAt: '2026-05-01T10:00:00.000Z' };
const routes = (extra: Routes = {}): Routes => ({
  ...as(),
  'GET /api/admin/marketing/settings': { body: settings },
  'POST /api/admin/marketing/audience-count': { body: { count: 5 } },
  'POST /api/admin/notifications/audience-count': { body: { count: 7 } },
  ...extra,
});

describe('Marketing in Portuguese', () => {
  it('lists campaigns with translated headers, statuses and progress, and leaves names and ids alone', async () => {
    mockStaffApi(
      routes({
        'GET /api/admin/marketing/campaigns': page([
          campaign({
            status: 'sending',
            startedAt: '2026-05-02T10:00:00.000Z',
            counts: { total: 10, queued: 7, sent: 3, failed: 0, skipped: 0 },
          }),
          campaign({
            id: 'cmp_bbbbbbbbbbbbbbbbbbbb',
            name: 'Outage notice',
            type: 'service',
            status: 'sent',
            completedAt: '2026-05-03T10:00:00.000Z',
          }),
        ]),
      }),
    );
    await renderAppIn('/admin/marketing/campaigns', 'pt-BR');
    const table = await screen.findByRole('table', { name: 'Campanhas' });
    for (const header of ['Campanha', 'Tipo', 'Status', 'Enviados', 'Quando'])
      expect(within(table).getByRole('columnheader', { name: header })).toBeInTheDocument();
    expect(await within(table).findByText('3 de 10')).toBeInTheDocument();
    expect(within(table).getByText('Enviando')).toBeInTheDocument();
    expect(within(table).getByText('Enviada')).toBeInTheDocument();
    expect(within(table).getByText('Serviço')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: /Spring update/ })).toHaveAttribute('href', `/admin/marketing/campaigns/${CID}`);
    expect(screen.getByRole('button', { name: 'Nova campanha' })).toBeInTheDocument();
    const tabs = screen.getByRole('navigation', { name: 'Seções de marketing' });
    expect(within(tabs).getByRole('link', { name: 'Limites de envio' })).toBeInTheDocument();
    expect(screen.queryByText('Load more')).not.toBeInTheDocument();
  });

  it('the campaign editor reads in Portuguese, keeps the markup samples, and explains an invalid country in Portuguese', async () => {
    const user = userEvent.setup();
    mockStaffApi(routes());
    await renderAppIn('/admin/marketing/campaigns/new', 'pt-BR');
    expect(await screen.findByLabelText('Mensagem')).toBeInTheDocument();
    expect(screen.getByLabelText('Nome (interno)')).toBeInTheDocument();
    expect(screen.getByLabelText('Assunto')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar rascunho' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar campanha…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar um teste para mim' })).toBeDisabled();
    expect(await screen.findByText('5 usuários inscritos')).toBeInTheDocument();
    expect(screen.getByText('Antes de enviar')).toBeInTheDocument();
    expect(screen.getByText('Há pelo menos um destinatário')).toBeInTheDocument();
    // The formatting help: prose is translated, the markup itself is untouched.
    await user.click(screen.getByText('Ajuda de formatação'));
    expect(screen.getByText('{{first_name}} — o primeiro nome da pessoa.')).toBeInTheDocument();
    expect(screen.getByText('**negrito** e *itálico*.')).toBeInTheDocument();
    // The preview chrome shows the sample name from the data, the typed subject stays as typed.
    await user.type(screen.getByLabelText('Assunto'), 'Hello');
    expect(screen.getByText('Hello', { selector: '.mk-subject' })).toBeInTheDocument();
    // A specific audience: the validation message is ours (Portuguese) and shows the typed code as typed.
    await user.click(screen.getByLabelText('Um público específico'));
    await user.type(screen.getByLabelText('Países'), 'XX');
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    expect(await screen.findByText(/"XX" não é um código de país que atendemos/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Status da verificação' })).toBeInTheDocument();
    expect(screen.getByLabelText('Aprovada')).toBeInTheDocument();
  });

  it('notifications and sending limits are translated; the postal address (data) is not', async () => {
    const user = userEvent.setup();
    mockStaffApi(
      routes({
        'GET /api/admin/notifications': page([
          {
            id: 'ntf_aaaaaaaaaaaaaaaaaaaa',
            title: 'Maintenance',
            body: 'We will be offline briefly.',
            kind: 'info',
            link: null,
            status: 'sent',
            audience: {},
            expiresAt: null,
            createdAt: '2026-05-01T10:00:00.000Z',
            sentAt: '2026-05-01T11:00:00.000Z',
            createdBy: 'Sam',
            recipients: 10,
            read: 4,
          },
        ]),
      }),
    );
    const view = await renderAppIn('/admin/notifications', 'pt-BR');
    await screen.findByRole('heading', { name: 'Notificações' });
    expect(screen.getByLabelText('Título')).toBeInTheDocument();
    expect(screen.getByLabelText('Texto')).toBeInTheDocument();
    expect(screen.getByLabelText('Link (opcional)')).toHaveAttribute('placeholder', '/balances');
    expect(await screen.findByText('7 contas')).toBeInTheDocument();
    expect(screen.getByLabelText('Prévia no sino')).toHaveTextContent('Título');
    const table = await screen.findByRole('table', { name: 'Notificações' });
    expect(await within(table).findByText('10 · 40% lidas')).toBeInTheDocument();
    expect(within(table).getByText('Maintenance')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Retirar' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    view.unmount();

    mockStaffApi(routes());
    await renderAppIn('/admin/marketing/limits', 'pt-BR');
    expect(await screen.findByText('12 de 500 enviados hoje (dia UTC).')).toBeInTheDocument();
    expect(screen.getByLabelText('Mensagens por segundo')).toHaveValue('2');
    expect(screen.getByLabelText('Endereço postal')).toHaveValue('Somewhere 1, Lisbon');
    const perSecond = screen.getByLabelText('Mensagens por segundo');
    await user.clear(perSecond);
    await user.type(perSecond, '99');
    await user.click(screen.getByRole('button', { name: 'Salvar limites' }));
    expect(await screen.findByText('Número inteiro de 1 a 10')).toBeInTheDocument();
  });
});
