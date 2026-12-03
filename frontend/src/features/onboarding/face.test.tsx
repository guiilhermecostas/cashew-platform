import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FACE_NOT_REQUIRED, type FaceState, type KycStateDto } from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, renderAppIn, session } from '../../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 40000 });

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The dialog has a close icon and a Close button in its footer: this is the footer one. */
const closeButton = (dialog: HTMLElement, name = 'Close') => within(dialog).getAllByRole('button', { name }).at(-1)!;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const inMin = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const inSec = (s: number) => new Date(Date.now() + s * 1000).toISOString();

const face = (over: Partial<FaceState> = {}): FaceState => ({
  required: true,
  status: 'sent',
  emailMasked: 'a•••@gmail.com',
  sentAt: new Date().toISOString(),
  expiresAt: inMin(5),
  recordedAt: null,
  resendAvailableAt: null,
  ...over,
});

const ready = (over: Partial<KycStateDto> = {}) =>
  kycState({
    status: 'in_progress',
    businessType: 'individual',
    country: 'BR',
    details: { businessType: 'individual', legalFirstName: 'Ada', legalLastName: 'Lovelace' },
    steps: { business: true, details: true, documents: true, payout: true },
    ...over,
  });

/** A server whose KYC state the test can change; `extra` handles the other calls. */
function serve(
  initial: KycStateDto,
  extra: (url: string, init: RequestInit) => ReturnType<Parameters<typeof mockApi>[0]> = () => undefined,
) {
  const box = { kyc: initial };
  const m = mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url === '/api/kyc' && (init.method ?? 'GET') === 'GET') return { body: box.kyc };
    return extra(url, init);
  });
  return { box, ...m };
}

async function submit(u: ReturnType<typeof user>, en = true) {
  await u.click(await screen.findByRole('checkbox', { name: en ? /I confirm that the information/ : /Confirmo que as informações/ }));
  await u.click(screen.getByRole('button', { name: en ? /(Re)?submit for review/i : /(Reenviar|Enviar) para análise/i }));
}

describe('the e-mail pop-up after submitting a Brazilian application', () => {
  const afterSubmit = () => ready({ status: 'pending_review', submittedAt: new Date().toISOString(), face: face() });

  it('opens when the submit succeeds: where the e-mail went, a live countdown of the real expiry, what the video is, and the spam hint', async () => {
    const u = user();
    const m = serve(ready({ face: face({ status: 'none', expiresAt: null, sentAt: null, emailMasked: null }) }), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = afterSubmit();
        return { body: m.box.kyc };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    const dialog = await screen.findByRole('dialog', { name: 'Check your e-mail' });
    expect(within(dialog).getByText('a•••@gmail.com').tagName).toBe('B');
    expect(dialog).toHaveTextContent(/with a link to record a short video/);
    expect(within(dialog).getByText(/The link in the e-mail expires in [45]:\d\d\./)).toBeInTheDocument();
    expect(within(dialog).getByText('Not there yet? Check your spam folder.')).toBeInTheDocument();
    const steps = within(dialog)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(steps).toEqual([
      'Turn your head slowly to one side',
      'Now turn it to the other side',
      'Look up',
      'Now look down',
      'Smile at the camera',
    ]);
    expect(dialog).toHaveTextContent(/our team can only approve it after the video is recorded/);
    // the countdown is live
    await advance(65_000);
    expect(within(dialog).getByText(/The link in the e-mail expires in (3:5\d|4:0\d)\./)).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/SMS|text message/i);
  });

  it('does not open for an application without a face verification (other countries, or the feature off)', async () => {
    const u = user();
    const m = serve(ready({ country: 'DE', face: { ...FACE_NOT_REQUIRED } }), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = ready({ country: 'DE', status: 'pending_review', face: { ...FACE_NOT_REQUIRED } });
        return { body: m.box.kyc };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    expect(await screen.findByRole('heading', { name: 'We’re reviewing your details' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Face verification' })).toBeNull();
    expect(screen.getByText(/Nothing needs your attention right now/)).toBeInTheDocument();
  });

  it('a server that does not send `face` at all (an older API) is the same as not required', async () => {
    const u = user();
    const m = serve(ready(), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = ready({ status: 'pending_review' });
        return { body: m.box.kyc };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    expect(await screen.findByRole('heading', { name: 'We’re reviewing your details' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('turns into a confirmation by itself when the video arrives (the page polls)', async () => {
    const u = user();
    const m = serve(ready(), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = afterSubmit();
        return { body: m.box.kyc };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    const dialog = await screen.findByRole('dialog', { name: 'Check your e-mail' });
    m.box.kyc = ready({ status: 'pending_review', face: face({ status: 'recorded', recordedAt: new Date().toISOString() }) });
    await advance(3500);
    expect(await screen.findByRole('dialog', { name: 'Validation complete' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/Our team will review the video together with your documents/);
    expect(within(dialog).queryByRole('button', { name: /Send/ })).toBeNull();
    await u.click(closeButton(dialog));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the link as opened, then as expired when its time is over, and offers a new e-mail', async () => {
    const u = user();
    const m = serve(ready(), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = ready({ status: 'pending_review', face: face({ status: 'opened', expiresAt: inSec(90) }) });
        return { body: m.box.kyc };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    const dialog = await screen.findByRole('dialog', { name: 'Check your e-mail' });
    expect(dialog).toHaveTextContent(/The link was opened/);
    await advance(95_000);
    expect(dialog).toHaveTextContent(/expired before the video was recorded/);
    expect(dialog).toHaveTextContent('a•••@gmail.com');
    expect(within(dialog).getByRole('button', { name: 'Send the e-mail again' })).toBeEnabled();
  });

  it('"Send the e-mail again" waits for the cooldown, then asks the server and reads the new link', async () => {
    const u = user();
    const m = serve(ready({ status: 'rejected', rejectionReason: 'Blurry photo', face: face({ status: 'none' }) }), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = ready({ status: 'pending_review', face: face({ resendAvailableAt: inSec(30) }) });
        return { body: m.box.kyc };
      }
      if (url === '/api/kyc/face/resend' && init.method === 'POST') {
        m.box.kyc = ready({ status: 'pending_review', face: face({ expiresAt: inMin(5), resendAvailableAt: inSec(60) }) });
        return { body: { ok: true } };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    const dialog = await screen.findByRole('dialog', { name: 'Check your e-mail' });
    expect(within(dialog).getByRole('button', { name: /Send again in \d+s/ })).toBeDisabled();
    await advance(31_000);
    const enabled = within(dialog).getByRole('button', { name: 'Send the e-mail again' });
    expect(enabled).toBeEnabled();
    await u.click(enabled);
    expect(await within(dialog).findByText(/A new e-mail is on its way\. The previous link no longer works\./)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: /Send again in \d+s/ })).toBeDisabled()); // a new cooldown from the server
    expect(m.calls.filter((c) => c.url === '/api/kyc/face/resend' && c.method === 'POST')).toHaveLength(1);
  });

  it('says why a new e-mail was refused (the server\u2019s message) and keeps the pop-up usable', async () => {
    const u = user();
    const m = serve(ready({ status: 'rejected', face: face({ status: 'none' }) }), (url, init) => {
      if (url === '/api/kyc/submit') {
        m.box.kyc = ready({ status: 'pending_review', face: face() });
        return { body: m.box.kyc };
      }
      if (url === '/api/kyc/face/resend' && init.method === 'POST')
        return {
          status: 429,
          body: { error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment before trying again.' } },
        };
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    const dialog = await screen.findByRole('dialog', { name: 'Check your e-mail' });
    await u.click(within(dialog).getByRole('button', { name: 'Send the e-mail again' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Too many requests. Please wait a moment before trying again.');
    expect(closeButton(dialog)).toBeEnabled();
  });

  it('closing it keeps the state on the status page, with the way to send again', async () => {
    const u = user();
    const m = serve(ready(), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = afterSubmit();
        return { body: m.box.kyc };
      }
      return undefined;
    });
    renderApp('/onboarding');
    await submit(u);
    const dialog = await screen.findByRole('dialog');
    await u.click(closeButton(dialog));
    expect(screen.queryByRole('dialog')).toBeNull();
    const card = screen.getByRole('region', { name: 'Face verification' });
    expect(card).toHaveTextContent('a•••@gmail.com');
    expect(within(card).getByRole('button', { name: 'Send the e-mail again' })).toBeInTheDocument();
  });
});

describe('the status page of an application in review', () => {
  const page = async (f: FaceState | undefined, lang?: 'pt-BR') => {
    const m = serve(ready({ status: 'pending_review', ...(f ? { face: f } : {}) }), (url, init) =>
      url === '/api/kyc/face/resend' && init.method === 'POST' ? { body: { ok: true } } : undefined,
    );
    if (lang) await renderAppIn('/onboarding', lang);
    else renderApp('/onboarding');
    await screen.findByRole('heading', { name: lang ? 'Estamos analisando seus dados' : 'We’re reviewing your details' });
    return m;
  };

  it('sent: where it went, the countdown, and the application says one step is left', async () => {
    await page(face());
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByText('a•••@gmail.com')).toBeInTheDocument();
    expect(card).toHaveTextContent(/The link in the e-mail expires in [45]:\d\d\./);
    expect(screen.getByText(/One step is left on your side: the face verification below/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing needs your attention right now/)).toBeNull();
  });

  it('opened', async () => {
    await page(face({ status: 'opened' }));
    expect(await screen.findByText('The link was opened. Finish the recording on the page that opened.')).toBeInTheDocument();
  });

  it('expired (from the server, or because the time is over): a new e-mail can be requested and the list is refreshed', async () => {
    const u = user();
    const m = await page(face({ status: 'expired' }));
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(card).toHaveTextContent(/expired before the video was recorded/);
    await u.click(within(card).getByRole('button', { name: 'Send the e-mail again' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/kyc/face/resend' && c.method === 'POST')).toBe(true));
    expect(await within(card).findByText(/A new e-mail is on its way/)).toBeInTheDocument();
    expect(m.calls.filter((c) => c.url === '/api/kyc' && c.method === 'GET').length).toBeGreaterThan(1);
  });

  it('a link that goes out of time while the page is open turns into "expired" without a reload', async () => {
    await page(face({ expiresAt: inSec(20) }));
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(card).toHaveTextContent(/The link in the e-mail expires in 0:[12]\d\./);
    await advance(22_000);
    expect(card).toHaveTextContent(/expired before the video was recorded/);
  });

  it('cooldown: the button is disabled with the seconds left', async () => {
    await page(face({ status: 'expired', resendAvailableAt: inSec(45) }));
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByRole('button', { name: /Send again in (4[45]|3\d)s/ })).toBeDisabled();
    await advance(46_000);
    expect(within(card).getByRole('button', { name: 'Send the e-mail again' })).toBeEnabled();
  });

  it('recorded: says so with the date, no resend, and the "Nothing needs your attention" line is back', async () => {
    await page(face({ status: 'recorded', recordedAt: '2026-11-18T12:00:00.000Z' }));
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(card).toHaveTextContent(/Face validation completed on .*2026.*Our team will review it together with your documents\./);
    expect(within(card).queryByRole('button')).toBeNull();
    expect(screen.getByText(/Nothing needs your attention right now/)).toBeInTheDocument();
  });

  it('not required: no card at all', async () => {
    await page({ ...FACE_NOT_REQUIRED });
    expect(screen.queryByRole('region', { name: 'Face verification' })).toBeNull();
  });

  it('the e-mail address is the masked one the server sent, nothing else about the person', async () => {
    await page(face());
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(card.textContent).not.toMatch(/ada@example\.com|\+1415|Lovelace/);
  });
});

describe('the pop-up and the status card in Brazilian Portuguese', () => {
  it('the pop-up after submitting', async () => {
    const u = user();
    const m = serve(ready(), (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST') {
        m.box.kyc = ready({ status: 'pending_review', face: face({ resendAvailableAt: inSec(30) }) });
        return { body: m.box.kyc };
      }
      return undefined;
    });
    await renderAppIn('/onboarding', 'pt-BR');
    await submit(u, false);
    const dialog = await screen.findByRole('dialog', { name: 'Confira seu e-mail' });
    expect(dialog).toHaveTextContent(/Enviamos um e-mail para a•••@gmail\.com com um link para gravar um vídeo curto\./);
    expect(within(dialog).getByText(/O link no e-mail expira em [45]:\d\d\./)).toBeInTheDocument();
    expect(within(dialog).getByText('Ainda não chegou? Confira a pasta de spam.')).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Vire a cabeça devagar para um lado',
      'Agora vire para o outro lado',
      'Olhe para cima',
      'Agora olhe para baixo',
      'Sorria para a câmera',
    ]);
    expect(within(dialog).getByRole('button', { name: /Enviar novamente em \d+s/ })).toBeDisabled();
    expect(closeButton(dialog, 'Fechar')).toBeInTheDocument();
    await advance(31_000);
    expect(within(dialog).getByRole('button', { name: 'Enviar o e-mail novamente' })).toBeEnabled();
    expect(dialog.textContent).not.toMatch(/Check your|e-mail address|Send/);
  });

  it('the status card: sent, expired and recorded', async () => {
    const m = serve(ready({ status: 'pending_review', face: face({ status: 'expired' }) }));
    await renderAppIn('/onboarding', 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Verificação facial' });
    expect(card).toHaveTextContent(/O link enviado para a•••@gmail\.com expirou antes de o vídeo ser gravado\./);
    expect(screen.getByText(/Falta uma etapa da sua parte: a verificação facial abaixo\./)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Enviar o e-mail novamente' })).toBeInTheDocument();
    m.box.kyc = ready({ status: 'pending_review', face: face({ status: 'recorded', recordedAt: '2026-11-18T12:00:00.000Z' }) });
    await advance(3500);
    expect(
      await within(card).findByText(/Validação facial concluída em .*2026.*Nossa equipe vai analisá-la junto com os seus documentos\./),
    ).toBeInTheDocument();
  });
});
