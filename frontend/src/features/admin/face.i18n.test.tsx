import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAppIn } from '../../test/helpers';
import { apiError, faceVerification, inFuture, mockStaffApi, staffSession, verificationDetail, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 150000 });
configure({ asyncUtilTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

const ACCOUNT = 'acct_merchant_0000001';
const route = (face: Record<string, unknown>, extra: Routes = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession('reviewer', { stepUpUntil: inFuture() }) },
  [`GET /api/admin/verifications/${ACCOUNT}`]: { body: verificationDetail({ country: 'BR', face: faceVerification(face) }) },
  ...extra,
});

describe('Staff console › Face verification in Portuguese', () => {
  it('recorded: card, badge, buttons and notes are Portuguese; the masked phone and the API paths are untouched', async () => {
    mockStaffApi(
      route({
        required: true,
        status: 'recorded',
        emailMasked: 'g••••@acme.test',
        sentAt: '2026-04-01T09:00:00.000Z',
        openedAt: '2026-04-01T09:01:00.000Z',
        recordedAt: '2026-04-01T09:02:00.000Z',
        sends: 1,
        video: {
          mime: 'video/webm',
          sizeBytes: 500_000,
          durationMs: 14_000,
          steps: [
            { step: 'left', startMs: 1_000, endMs: 5_000 },
            { step: 'right', startMs: 5_500, endMs: 9_500 },
            { step: 'smile', startMs: 10_000, endMs: 14_000 },
          ],
        },
      }),
    );
    await renderAppIn(`/admin/verifications/${ACCOUNT}`, 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Verificação facial' });
    expect(within(card).getByText('Gravado')).toBeInTheDocument();
    expect(within(card).getByText('g••••@acme.test')).toBeInTheDocument();
    for (const label of ['Status', 'E-mail', 'E-mails enviados', 'Gravado em', 'Vídeo'])
      expect(within(card).getByText(label)).toBeInTheDocument();
    expect(within(card).getByText(/^1 · último em /)).toBeInTheDocument();
    expect(within(card).getByLabelText('Vídeo da verificação facial')).toHaveAttribute(
      'src',
      `/api/admin/verifications/${ACCOUNT}/face/video`,
    );
    const jump = within(card).getByRole('group', { name: 'Ir para um movimento' });
    expect(within(jump).getByRole('button', { name: /^Esquerda/ })).toBeInTheDocument();
    expect(within(jump).getByRole('button', { name: /^Direita/ })).toBeInTheDocument();
    expect(within(jump).getByRole('button', { name: /^Sorriso/ })).toBeInTheDocument();
    expect(within(card).getByText(/^O vídeo não tem som\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aprovar' })).toBeEnabled();
    for (const english of ['Face verification', 'Recorded', 'Left', 'Smile', 'Jump to a movement'])
      expect(screen.queryByText(english)).toBeNull();
  });

  it('waiting: the badge, the reason Approve is off and the new-e-mail dialog are Portuguese, and so is the server refusal', async () => {
    mockStaffApi(
      route(
        {
          required: true,
          status: 'sent',
          emailMasked: 'g••••@acme.test',
          sentAt: '2026-04-01T09:00:00.000Z',
          expiresAt: inFuture(),
          sends: 1,
        },
        {
          [`POST /api/admin/verifications/${ACCOUNT}/face/resend`]: apiError(
            409,
            'face_required',
            'The face verification has not been recorded yet.',
          ),
        },
      ),
    );
    await renderAppIn(`/admin/verifications/${ACCOUNT}`, 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Verificação facial' });
    expect(within(card).getByText('Aguardando o link do e-mail')).toBeInTheDocument();
    expect(within(card).getByText('O link expira em')).toBeInTheDocument();
    const approve = screen.getByRole('button', { name: 'Aprovar' });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(
      /A verificação facial ainda não foi gravada\. Você poderá aprovar depois que a pessoa gravar o vídeo, ou rejeitar agora\./,
    );

    await userEvent.click(within(card).getByRole('button', { name: 'Enviar novo e-mail' }));
    const dialog = await screen.findByRole('dialog', { name: 'Enviar um novo e-mail?' });
    expect(within(dialog).getByText(/^O link do e-mail anterior deixa de funcionar\./)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enviar e-mail' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('O e-mail não foi enviado');
    expect(alert).toHaveTextContent('A verificação facial ainda não foi gravada.'); // a server message is translated where the error is made
  });

  it('expired, and not required: Portuguese', async () => {
    mockStaffApi(
      route({ required: true, status: 'expired', emailMasked: 'g••••@acme.test', sends: 2, expiresAt: '2026-04-01T09:05:00.000Z' }),
    );
    await renderAppIn(`/admin/verifications/${ACCOUNT}`, 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Verificação facial' });
    expect(within(card).getByText('Link expirado')).toBeInTheDocument();
    expect(within(card).getByText(/^O link expirou antes de o vídeo ser gravado\./)).toBeInTheDocument();
  });

  it('a Brazilian application without the requirement reads "Não exigida"', async () => {
    mockStaffApi(route({}));
    await renderAppIn(`/admin/verifications/${ACCOUNT}`, 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Verificação facial' });
    expect(within(card).getByText('Não exigida')).toBeInTheDocument();
  });
});
