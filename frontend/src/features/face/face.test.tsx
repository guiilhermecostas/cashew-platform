import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FACE_META_HEADER, FACE_TOKEN_HEADER, FaceMetaSchema } from '@cashew/shared';
import { mockApi, renderApp, unauthorized } from '../../test/helpers';
import { FakeRecorder, FakeXhr, TOKEN, camera, faceSession, installFaceBrowser } from './faceHarness';

configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 30000 });

beforeEach(() => {
  // Real time keeps flowing (testing-library's waitFor needs it); `advance` jumps the clock for the 14-second recording and the 5-minute link.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  installFaceBrowser();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

type OpenReply = { status?: number; body?: unknown };
function serve(open: OpenReply | (() => OpenReply) = () => ({ body: faceSession() })) {
  return mockApi((url) => {
    if (url === '/api/auth/session') return unauthorized;
    if (url === '/api/face/open') return typeof open === 'function' ? open() : open;
    return undefined;
  });
}
const invalid = { status: 404, body: { error: { code: 'not_found', message: 'This link is not valid or has expired.' } } };

/** Opens the page, ticks the consent box, turns the camera on and gets to the "Get ready" screen. */
async function toPreview() {
  const u = user();
  const view = renderApp(`/face#${TOKEN}`);
  await screen.findByRole('heading', { name: 'Record a short video to confirm your identity' });
  await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
  await u.click(screen.getByRole('button', { name: 'Turn on the camera' }));
  await screen.findByRole('heading', { name: 'Get ready' });
  return { u, ...view };
}

/** Starts the recording and lets it run through the lead-in and all three movements. */
async function record(u: ReturnType<typeof user>) {
  await u.click(screen.getByRole('button', { name: 'Start recording' }));
  await screen.findByRole('heading', { name: 'Recording in progress' });
}

describe('the capture page: opening the link', () => {
  it('sends the token only in the header, never in the URL, and takes it out of the address bar', async () => {
    const api = serve();
    const { router } = renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Record a short video to confirm your identity' });
    const open = api.calls.find((c) => c.url === '/api/face/open')!;
    expect(open.method).toBe('POST');
    expect(open.headers[FACE_TOKEN_HEADER]).toBe(TOKEN);
    expect(open.url).not.toContain(TOKEN);
    expect(api.calls.every((c) => !c.url.includes(TOKEN))).toBe(true);
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    expect(router.state.location.pathname).toBe('/face');
    expect(document.body.innerHTML).not.toContain(TOKEN); // not rendered anywhere either
    expect(JSON.stringify(Object.entries(window.localStorage))).not.toContain(TOKEN);
  });

  it('one plain answer for a link that is unknown, expired or replaced: the page never says which', async () => {
    serve(invalid);
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'This link is not valid or has expired.' })).toBeInTheDocument();
    expect(screen.getByText(/ask for a new e-mail/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on the camera' })).toBeNull();
  });

  it('a malformed address is the same answer without asking the server anything', async () => {
    const api = serve();
    renderApp('/face#not-a-token');
    expect(await screen.findByRole('heading', { name: 'This link is not valid or has expired.' })).toBeInTheDocument();
    expect(api.calls.some((c) => c.url === '/api/face/open')).toBe(false);
  });

  it('a session whose time has already passed is the same answer', async () => {
    serve({ body: faceSession({ expiresAt: new Date(Date.now() - 1000).toISOString() }) });
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'This link is not valid or has expired.' })).toBeInTheDocument();
  });

  it('a link that already delivered its video just says it is done', async () => {
    serve({ body: faceSession({ recorded: true }) });
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Video received' })).toBeInTheDocument();
    expect(camera.getUserMedia).not.toHaveBeenCalled();
  });

  it('when the server cannot be reached the person can try again', async () => {
    let calls = 0;
    serve(() => (++calls === 1 ? { status: 503, body: {} } : { body: faceSession() }));
    const u = user();
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'We could not open your link' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Record a short video to confirm your identity' })).toBeInTheDocument();
  });

  it('shows the link countdown and keeps it honest', async () => {
    serve();
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByText(/This link expires in [45]:\d\d\./)).toBeInTheDocument();
    await advance(60_000);
    expect(screen.getByText(/This link expires in (3:5\d|4:0\d)\./)).toBeInTheDocument();
  });
});

describe('the capture page: consent and camera', () => {
  it('the notice says what is recorded, who sees it and why, and the camera does not start without the explicit consent', async () => {
    serve();
    const u = user();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    expect(screen.getByText(/no sound/)).toBeInTheDocument();
    expect(screen.getByText(/compare your face with your documents/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    const go = screen.getByRole('button', { name: 'Turn on the camera' });
    expect(go).toBeDisabled();
    await u.click(go);
    expect(camera.getUserMedia).not.toHaveBeenCalled();
    await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
    expect(go).toBeEnabled();
    await u.click(go);
    await screen.findByRole('heading', { name: 'Get ready' });
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('asks for the front camera at a small size and NEVER for the microphone', async () => {
    serve();
    await toPreview();
    expect(camera.getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
  });

  it('shows a mirrored preview that says plainly it is not recording yet', async () => {
    serve();
    await toPreview();
    const video = screen.getByLabelText('Camera preview') as HTMLVideoElement;
    expect(video.srcObject).toBe(camera.streams[0]);
    expect(video).toHaveClass('face-video'); // mirrored by CSS
    expect(video.muted).toBe(true);
    expect(screen.getByText('Camera on, not recording')).toBeInTheDocument();
  });

  it('permission denied: says how to fix it and lets the person try again', async () => {
    serve();
    camera.deny('NotAllowedError');
    const u = user();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
    await u.click(screen.getByRole('button', { name: 'Turn on the camera' }));
    expect(await screen.findByRole('heading', { name: 'The camera is blocked' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Allow it for this page in your browser settings/);
    camera.allow();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Get ready' })).toBeInTheDocument();
  });

  it('no camera on the device and a camera in use by another app are told apart', async () => {
    serve();
    camera.deny('NotFoundError');
    const u = user();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
    await u.click(screen.getByRole('button', { name: 'Turn on the camera' }));
    expect(await screen.findByRole('heading', { name: 'No camera found' })).toBeInTheDocument();
    // (no retry button for a missing camera: the message is the answer)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('a browser that cannot record (no MediaRecorder) is told so before anything is asked', async () => {
    installFaceBrowser({ recorder: false });
    serve();
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'This browser cannot record video' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(camera.getUserMedia).not.toHaveBeenCalled();
  });

  it('a browser without a camera API (an insecure page) is the same message', async () => {
    installFaceBrowser({ mediaDevices: false });
    serve();
    renderApp(`/face#${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'This browser cannot record video' })).toBeInTheDocument();
  });

  it('leaving the page stops the camera', async () => {
    serve();
    const { unmount } = await toPreview();
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(false);
    unmount();
    expect(camera.streams[0]!.tracks[0]!.stop).toHaveBeenCalled();
  });
});

describe('the capture page: the guided recording and the upload', () => {
  it('records left, right, smile with a countdown, then sends the video with the timings and the token in headers', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);

    const rec = FakeRecorder.instances[0]!;
    expect(rec.options).toMatchObject({ mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 1_000_000 });
    // the recording is unmistakable
    expect(screen.getByText('Recording')).toBeInTheDocument();
    const live = screen.getByRole('status', { name: '' });
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('Look straight at the camera');

    await advance(2100);
    expect(live).toHaveTextContent('Look to your left');
    expect(screen.getByText('Movement 1 of 3')).toBeInTheDocument();
    await advance(4000);
    expect(live).toHaveTextContent('Look to your right');
    await advance(4000);
    expect(live).toHaveTextContent('Smile at the camera');
    expect(rec.state).toBe('recording');

    await advance(4100);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    expect(rec.state).toBe('inactive');
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(true); // the camera goes off as soon as the recording ends

    const xhr = FakeXhr.instances[0]!;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('/api/face/video');
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.headers[FACE_TOKEN_HEADER]).toBe(TOKEN);
    expect(xhr.headers['content-type']).toBe('video/webm'); // the bare type, not "…;codecs=vp9"
    expect((xhr.body as Blob).size).toBe(2048);
    const meta = JSON.parse(xhr.headers[FACE_META_HEADER]!);
    expect(FaceMetaSchema.safeParse(meta).success).toBe(true);
    expect(meta.consent).toBe(true);
    expect(meta.steps.map((s: { step: string }) => s.step)).toEqual(['left', 'right', 'smile']);
    // each movement was asked for 4 s after the previous one, after a 2 s lead-in (a few ms of timer jitter allowed)
    const [l, r, s] = meta.steps as Array<{ startMs: number; endMs: number }>;
    expect(l!.startMs).toBeGreaterThanOrEqual(2000);
    expect(l!.startMs).toBeLessThan(2400);
    expect(r!.startMs).toBe(l!.endMs);
    expect(s!.startMs).toBe(r!.endMs);
    expect(r!.startMs - l!.startMs).toBeGreaterThanOrEqual(3900);
    expect(meta.durationMs).toBeGreaterThanOrEqual(14000);

    expect(await screen.findByText(/Sending your video/)).toBeInTheDocument();
    act(() => xhr.progress(512, 2048));
    expect(screen.getByText('25% sent. Keep this page open.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute('value', '0.25');
    act(() => xhr.respond(200, { recorded: true }));
    expect(await screen.findByRole('heading', { name: 'Video received' })).toBeInTheDocument();
    expect(screen.getByText(/You can close this page/)).toBeInTheDocument();
  });

  it('uses MP4 on a browser that only records MP4 (iPhone) and says so in Content-Type', async () => {
    FakeRecorder.supported = ['video/mp4'];
    serve();
    const { u } = await toPreview();
    await record(u);
    expect(FakeRecorder.instances[0]!.options.mimeType).toBe('video/mp4');
    await advance(14_200);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    expect(FakeXhr.instances[0]!.headers['content-type']).toBe('video/mp4');
  });

  it('a failed upload keeps the recording and can be sent again while the link works', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await advance(14_200);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    act(() => FakeXhr.instances[0]!.fail());
    expect(await screen.findByRole('heading', { name: 'The video was not sent' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Check your connection/);
    await u.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(2));
    const [first, second] = FakeXhr.instances;
    expect(second!.body).toBe(first!.body); // the same recording, not a new one
    expect(second!.headers[FACE_META_HEADER]).toBe(first!.headers[FACE_META_HEADER]);
    act(() => second!.respond(500, {}));
    expect(await screen.findByText(/Something went wrong on our side/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(3));
    act(() => FakeXhr.instances[2]!.respond(200, { recorded: true }));
    expect(await screen.findByRole('heading', { name: 'Video received' })).toBeInTheDocument();
  });

  it('a recording the server will not take can only be recorded again (a new camera session, no consent asked twice)', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await advance(14_200);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    act(() => FakeXhr.instances[0]!.respond(413, { error: { code: 'validation_error', message: 'Too large' } }));
    expect(await screen.findByText(/too large to send/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Record again' }));
    await screen.findByRole('heading', { name: 'Get ready' });
    expect(camera.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('409 (the video is already there) is a success; 404 (the link ran out) is the uniform invalid answer', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await advance(14_200);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    act(() => FakeXhr.instances[0]!.respond(409, {}));
    expect(await screen.findByRole('heading', { name: 'Video received' })).toBeInTheDocument();
  });

  it('404 on upload: the link is no longer valid', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await advance(14_200);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    act(() => FakeXhr.instances[0]!.respond(404, invalid.body));
    expect(await screen.findByRole('heading', { name: 'This link is not valid or has expired.' })).toBeInTheDocument();
  });

  it('"Stop and start over" throws the recording away and nothing is sent', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await advance(3000);
    await u.click(screen.getByRole('button', { name: 'Stop and start over' }));
    expect(await screen.findByRole('heading', { name: 'Get ready' })).toBeInTheDocument();
    await advance(20_000);
    expect(FakeXhr.instances).toHaveLength(0);
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(false); // the preview is still on
  });

  it('hiding the page while recording cancels it: the phone may cut the camera, and a partial video is never sent', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await advance(3000);
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    state.mockRestore();
    expect(await screen.findByRole('heading', { name: 'The recording was interrupted' })).toBeInTheDocument();
    await advance(20_000);
    expect(FakeXhr.instances).toHaveLength(0);
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(true);
  });

  it('a recorder that gives nothing back is an error, not an empty upload', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    const rec = FakeRecorder.instances[0]!;
    rec.stop = function (this: FakeRecorder) {
      this.state = 'inactive';
      this.onstop?.(); // no data at all
    };
    await advance(14_200);
    expect(await screen.findByRole('heading', { name: 'The recording failed' })).toBeInTheDocument();
    expect(FakeXhr.instances).toHaveLength(0);
  });
});

describe('the capture page: the link runs out', () => {
  it('while the person is reading the notice: the page says so and the camera cannot be started', async () => {
    serve({ body: faceSession({ expiresAt: new Date(Date.now() + 90_000).toISOString() }) });
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    await advance(91_000);
    expect(await screen.findByRole('heading', { name: 'The link has expired' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on the camera' })).toBeNull();
  });

  it('while recording: it stops, nothing is sent, the camera goes off and the person is told', async () => {
    serve({ body: faceSession({ expiresAt: new Date(Date.now() + 8_000).toISOString() }) });
    const { u } = await toPreview();
    await record(u);
    await advance(9_000);
    expect(await screen.findByRole('heading', { name: 'The link has expired' })).toBeInTheDocument();
    expect(screen.getByText(/nothing was saved/)).toBeInTheDocument();
    expect(FakeRecorder.instances[0]!.state).toBe('inactive');
    expect(FakeRecorder.instances[0]!.stopCalls).toBeGreaterThan(0);
    await advance(20_000);
    expect(FakeXhr.instances).toHaveLength(0);
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(true);
  });

  it('while the browser is still asking for permission: a camera that arrives late is switched off at once', async () => {
    serve({ body: faceSession({ expiresAt: new Date(Date.now() + 5_000).toISOString() }) });
    let release: (s: unknown) => void = () => {};
    camera.getUserMedia.mockImplementation(() => new Promise((res) => (release = res)));
    const u = user();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
    await u.click(screen.getByRole('button', { name: 'Turn on the camera' }));
    await screen.findByRole('heading', { name: 'Allow the camera' });
    await advance(6_000);
    expect(await screen.findByRole('heading', { name: 'The link has expired' })).toBeInTheDocument();
    const late = {
      tracks: [{ stop: vi.fn() }],
      getTracks() {
        return this.tracks;
      },
    };
    await act(async () => release(late));
    expect(late.tracks[0]!.stop).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'The link has expired' })).toBeInTheDocument();
  });
});

describe('the capture page: accessibility and layout', () => {
  it('moves focus to the heading of each screen and keeps one h1', async () => {
    serve();
    await toPreview();
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0]).toHaveFocus();
  });

  it('works from the keyboard: the consent box and the button are real controls', async () => {
    serve();
    const u = user();
    renderApp(`/face#${TOKEN}`);
    const box = await screen.findByRole('checkbox', { name: /agree to be recorded/ });
    box.focus();
    await u.keyboard(' ');
    expect(box).toBeChecked();
    await u.tab();
    expect(screen.getByRole('button', { name: 'Turn on the camera' })).toHaveFocus();
    await u.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Get ready' })).toBeInTheDocument();
  });

  it('shows no sign-in chrome and makes no call to the signed-in API but the shell’s own session probe', async () => {
    const api = serve();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    const urls = api.calls.map((c) => c.url);
    expect(urls.filter((u) => u !== '/api/auth/session' && u !== '/api/face/open')).toEqual([]);
    expect(within(document.body).queryByRole('navigation')).toBeNull();
  });
});
