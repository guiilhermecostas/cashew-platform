import { act, configure, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderAppIn, unauthorized } from '../../test/helpers';
import { FakeXhr, POSES, TOKEN, camera, faceSession, installFaceBrowser, installFaceDetector, removeFaceDetector } from './faceHarness';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 40000 });

let model: ReturnType<typeof installFaceDetector>;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  installFaceBrowser();
  model = installFaceDetector();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  removeFaceDetector();
});
const see = async (p: typeof POSES.neutral | null, ms: number) => {
  model.detector.current = p;
  await advance(ms);
};

const serve = (open: { status?: number; body?: unknown } = { body: faceSession() }) =>
  mockApi((url) => (url === '/api/auth/session' ? unauthorized : url === '/api/face/open' ? open : undefined));
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the capture page in Brazilian Portuguese', () => {
  it('the notice, the consent and the button are Portuguese; nothing English is left', async () => {
    serve();
    await renderAppIn(`/face#${TOKEN}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Grave um vídeo curto para confirmar sua identidade' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Antes de começar' })).toBeInTheDocument();
    expect(screen.getByText(/O microfone não é usado: o vídeo não tem som\./)).toBeInTheDocument();
    expect(
      screen.getByText(/Você olha para um lado, depois para o outro, depois para cima, depois para baixo e então sorri\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Se um movimento não for percebido, nada é enviado e você recomeça\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Política de Privacidade' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('checkbox', { name: /Li este aviso e concordo em ser gravado\(a\) em vídeo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ligar a câmera' })).toBeDisabled();
    expect(await screen.findByText(/Este link expira em \d:\d\d\./)).toBeInTheDocument();
    for (const english of ['Before you start', 'Turn on the camera', 'Record a short video to confirm your identity'])
      expect(screen.queryByText(english), english).toBeNull();
  });

  it('the recording instructions, the countdown labels and the final message are Portuguese', async () => {
    serve();
    const u = user();
    await renderAppIn(`/face#${TOKEN}`, 'pt-BR');
    await u.click(await screen.findByRole('checkbox', { name: /Li este aviso/ }));
    await u.click(screen.getByRole('button', { name: 'Ligar a câmera' }));
    expect(await screen.findByRole('heading', { name: 'Prepare-se' })).toBeInTheDocument();
    expect(screen.getByLabelText('Pré-visualização da câmera')).toBeInTheDocument();
    expect(screen.getByText('Câmera ligada, sem gravar')).toBeInTheDocument();
    await advance(300);
    await u.click(await screen.findByRole('button', { name: 'Iniciar gravação' }));
    expect(await screen.findByRole('heading', { name: 'Gravação em andamento' })).toBeInTheDocument();
    expect(screen.getByText('Gravando')).toBeInTheDocument();
    const live = () => document.querySelector('.face-instruction')!;
    expect(live()).toHaveTextContent('Olhe direto para a câmera e fique parado');
    await see(POSES.neutral, 1300);
    expect(live()).toHaveTextContent('Vire a cabeça devagar para um lado');
    expect(screen.getByText('Movimento 1 de 5')).toBeInTheDocument();
    await see(POSES.side(1), 500);
    expect(live()).toHaveTextContent('Agora vire para o outro lado');
    await see(POSES.neutral, 160);
    await see(POSES.side(-1), 500);
    expect(live()).toHaveTextContent('Olhe para cima');
    await see(POSES.neutral, 160);
    await see(POSES.tilt(-1), 500);
    expect(live()).toHaveTextContent('Agora olhe para baixo');
    await see(POSES.neutral, 160);
    await see(POSES.tilt(1), 500);
    expect(live()).toHaveTextContent('Sorria para a câmera');
    await see(POSES.neutral, 160);
    await see(POSES.smile, 500);
    await advance(600);
    expect(await screen.findByText(/Enviando o seu vídeo/)).toBeInTheDocument();
    act(() => FakeXhr.instances[0]!.progress(1, 2));
    expect(screen.getByText('50% enviado. Mantenha esta página aberta.')).toBeInTheDocument();
    act(() => FakeXhr.instances[0]!.fail());
    expect(await screen.findByRole('heading', { name: 'O vídeo não foi enviado' })).toBeInTheDocument();
    expect(screen.getByText(/Verifique sua conexão e envie o vídeo novamente/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gravar novamente' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Enviar novamente' }));
    act(() => FakeXhr.instances[1]!.respond(200, { recorded: true }));
    expect(await screen.findByRole('heading', { name: 'Vídeo recebido' })).toBeInTheDocument();
    expect(screen.getByText(/Você pode fechar esta página e voltar para a Cash\.ew/)).toBeInTheDocument();
  });

  it('the readiness hints and the "movement not seen" message are Portuguese, and name the movement', async () => {
    serve();
    const u = user();
    await renderAppIn(`/face#${TOKEN}`, 'pt-BR');
    await u.click(await screen.findByRole('checkbox', { name: /Li este aviso/ }));
    await u.click(screen.getByRole('button', { name: 'Ligar a câmera' }));
    await screen.findByRole('heading', { name: 'Prepare-se' });
    model.detector.current = null;
    await advance(300);
    expect(await screen.findByText('Não conseguimos ver seu rosto. Entre no quadro e olhe para a câmera.')).toBeInTheDocument();
    model.detector.current = POSES.neutral;
    await advance(300);
    await u.click(await screen.findByRole('button', { name: 'Iniciar gravação' }));
    await see(POSES.neutral, 1300 + 10_500);
    expect(await screen.findByRole('heading', { name: 'Não conseguimos confirmar seus movimentos' })).toBeInTheDocument();
    expect(screen.getByText('Não vimos você virar para um lado. Nada foi enviado.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });

  it('the uniform invalid message, the camera errors and the expiry are Portuguese', async () => {
    serve({ status: 404, body: {} });
    await renderAppIn(`/face#${TOKEN}`, 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Este link não é válido ou expirou.' })).toBeInTheDocument();
    expect(screen.getByText(/peça um novo e-mail/)).toBeInTheDocument();
  });

  it('camera permission denied, in Portuguese', async () => {
    serve();
    camera.deny('NotAllowedError');
    const u = user();
    await renderAppIn(`/face#${TOKEN}`, 'pt-BR');
    await u.click(await screen.findByRole('checkbox', { name: /Li este aviso/ }));
    await u.click(screen.getByRole('button', { name: 'Ligar a câmera' }));
    expect(await screen.findByRole('heading', { name: 'A câmera está bloqueada' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });

  it('link expiry while reading, in Portuguese', async () => {
    serve({ body: faceSession({ expiresAt: new Date(Date.now() + 60_000).toISOString() }) });
    await renderAppIn(`/face#${TOKEN}`, 'pt-BR');
    await screen.findByRole('heading', { name: 'Antes de começar' });
    await advance(62_000);
    expect(await screen.findByRole('heading', { name: 'O link expirou' })).toBeInTheDocument();
    expect(screen.getByText(/nada foi salvo/)).toBeInTheDocument();
  });
});
