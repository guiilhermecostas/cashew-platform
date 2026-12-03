import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FACE_CHECK, FACE_LIMITS, FACE_META_HEADER, FACE_TOKEN_HEADER, FaceMetaSchema } from '@cashew/shared';
import { mockApi, renderApp, unauthorized } from '../../test/helpers';
import {
  FakeRecorder,
  FakeXhr,
  POSES,
  TOKEN,
  camera,
  faceSession,
  installFaceBrowser,
  installFaceDetector,
  pose,
  removeFaceDetector,
} from './faceHarness';

configure({ asyncUtilTimeout: 6000 });
/** What the oval over the camera shows (FaceGuide): how many movements are ticked off, and which arrow is pulsing. */
const doneDots = () => document.querySelectorAll('.face-dot[data-state="done"]').length;
const cue = () =>
  document.querySelector('.face-cue-sides')
    ? 'sides'
    : document.querySelector('.face-cue-up')
      ? 'up'
      : document.querySelector('.face-cue-down')
        ? 'down'
        : document.querySelector('.face-cue-smile')
          ? 'smile'
          : null;
const tone = () => document.querySelector('.face-guide-svg')?.getAttribute('data-tone');

vi.setConfig({ testTimeout: 30000 });

let model: ReturnType<typeof installFaceDetector>;
beforeEach(() => {
  // Real time keeps flowing (testing-library's waitFor needs it); `advance` jumps the clock for the recording and the 5-minute link.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  installFaceBrowser();
  model = installFaceDetector(); // the face-landmark model is played by the test: `model.detector.current` is what the camera "sees"
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  removeFaceDetector();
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

/** The face is in the frame: the readiness line says so and the button is live. */
async function readyToStart() {
  await advance(300);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Start face validation' })).toBeEnabled());
}

/** Starts the recording (the person is in the frame). */
async function record(u: ReturnType<typeof user>) {
  await readyToStart();
  await u.click(screen.getByRole('button', { name: 'Start face validation' }));
  await screen.findByRole('heading', { name: 'Recording in progress' });
}

/** What the camera sees, for `ms`. */
const see = async (p: typeof POSES.neutral | null, ms: number) => {
  model.detector.current = p;
  await advance(ms);
};
const SEQUENCE = [POSES.side(1), POSES.side(-1), POSES.tilt(-1), POSES.tilt(1), POSES.smile];
/** A person who does everything asked: looks straight, then the five movements (each held half a second, with a pause between). */
async function makeEveryMovement(upTo = SEQUENCE.length) {
  await see(POSES.neutral, 1300);
  for (const p of SEQUENCE.slice(0, upTo)) {
    await see(p, 500);
    await see(POSES.neutral, 160);
  }
}
/** Records, makes every movement and waits for the page to start sending. */
async function toUpload(u: ReturnType<typeof user>) {
  await record(u);
  await makeEveryMovement();
  await advance(600);
  await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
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
    expect(await screen.findByRole('heading', { name: 'Validation complete' })).toBeInTheDocument();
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

describe('the capture page: getting ready', () => {
  it('waits for the check to load (it is large) and says so, then goes on by itself', async () => {
    model = installFaceDetector({ manual: true });
    serve();
    const u = user();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
    await u.click(screen.getByRole('button', { name: 'Turn on the camera' }));
    expect(await screen.findByRole('heading', { name: 'Getting the check ready' })).toBeInTheDocument();
    expect(screen.getByText(/loading the check that confirms your movements/)).toBeInTheDocument();
    expect(model.loads).toHaveBeenCalledTimes(1); // started while the notice was being read, not again now
    await act(async () => model.release());
    expect(await screen.findByRole('heading', { name: 'Get ready' })).toBeInTheDocument();
  });

  it('a check that cannot load means nothing is recorded: it says so, switches the camera off and can try again', async () => {
    model = installFaceDetector({ fail: true });
    serve();
    const u = user();
    renderApp(`/face#${TOKEN}`);
    await screen.findByRole('heading', { name: 'Before you start' });
    await u.click(screen.getByRole('checkbox', { name: /agree to be recorded/ }));
    await u.click(screen.getByRole('button', { name: 'Turn on the camera' }));
    expect(await screen.findByRole('heading', { name: 'The movement check could not start' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load the check/);
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(true);
    expect(FakeRecorder.instances).toHaveLength(0);
    // the same page can try again (the failure is forgotten, the model is asked for once more)
    model = installFaceDetector();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Get ready' })).toBeInTheDocument();
    expect(model.loads).toHaveBeenCalled();
  });

  it('does not let the recording start until the face can be read, and says what to fix', async () => {
    serve();
    await toPreview();
    const start = screen.getByRole('button', { name: 'Start face validation' });
    model.detector.current = null;
    await advance(300);
    expect(await screen.findByText('We cannot see your face. Fit it inside the oval and look at the camera.')).toBeInTheDocument();
    expect(start).toBeDisabled();
    model.detector.current = pose({ size: 0.1 });
    await advance(300);
    expect(await screen.findByText('Move a little closer to the camera.')).toBeInTheDocument();
    model.detector.current = pose({ size: 0.9 });
    await advance(300);
    expect(await screen.findByText('Move a little farther from the camera.')).toBeInTheDocument();
    model.detector.current = pose({ cx: 0.9 });
    await advance(300);
    expect(await screen.findByText('Center your face in the oval.')).toBeInTheDocument();
    expect(start).toBeDisabled();
    model.detector.current = POSES.neutral;
    await advance(300);
    expect(await screen.findByText('We can see you. Press the button when you are ready.')).toBeInTheDocument();
    expect(start).toBeEnabled();
  });

  it('draws an oval over the camera, dashed while the face is not found, amber while it must move, green when it fits', async () => {
    serve();
    await toPreview();
    expect(document.querySelector('.face-ring')).toBeInTheDocument();
    expect(document.querySelector('.face-dim')).toBeInTheDocument();
    model.detector.current = null;
    await advance(300);
    expect(tone()).toBe('adjust'); // no face: asked to fit it inside
    model.detector.current = pose({ size: 0.9 });
    await advance(300);
    expect(tone()).toBe('adjust');
    model.detector.current = POSES.neutral;
    await advance(300);
    expect(tone()).toBe('ready');
    expect(document.querySelector('.face-dot')).not.toBeInTheDocument(); // the five dots belong to the check
    expect(document.querySelector('.face-tick[data-lit]')).not.toBeInTheDocument(); // nothing is done yet: no stick is lit
  });

  it('the guidance is over the camera, not under it: the line sits inside the picture and nothing explains the oval below it', async () => {
    serve();
    await toPreview();
    const stage = document.querySelector('.face-stage')!;
    expect(stage.querySelector('.face-caption')).toBeInTheDocument();
    expect(document.querySelectorAll('.face-card > p, .face-card p.face-msg').length).toBe(0);
  });

  it('the model is let go when the page is left', async () => {
    serve();
    const { unmount } = await toPreview();
    unmount();
    expect(model.detector.close).toHaveBeenCalled();
  });
});

describe('the capture page: the guided recording and the upload', () => {
  it('asks for each movement in turn, ticks them off as they are SEEN, then sends the video with what was measured', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);

    const rec = FakeRecorder.instances[0]!;
    expect(rec.options).toMatchObject({ mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 1_000_000 });
    // the recording is unmistakable
    expect(screen.getByText('Recording')).toBeInTheDocument();
    const instruction = () => document.querySelector('.face-caption')!;
    expect(instruction()).toHaveAttribute('aria-live', 'polite');
    expect(instruction()).toHaveTextContent('Look straight at the camera and hold still');

    await see(POSES.neutral, 1300);
    expect(instruction()).toHaveTextContent('Turn your head slowly to one side');
    expect(doneDots()).toBe(0);
    expect(cue()).toBe('sides');
    await see(POSES.side(1), 500);
    expect(instruction()).toHaveTextContent('Now turn it to the other side');
    expect(doneDots()).toBe(1);
    await see(POSES.neutral, 160);
    await see(POSES.side(-1), 500);
    expect(instruction()).toHaveTextContent('Look up');
    expect(cue()).toBe('up');
    await see(POSES.neutral, 160);
    await see(POSES.tilt(-1), 500);
    expect(instruction()).toHaveTextContent('Now look down');
    expect(cue()).toBe('down');
    await see(POSES.neutral, 160);
    await see(POSES.tilt(1), 500);
    expect(instruction()).toHaveTextContent('Smile at the camera');
    expect(cue()).toBe('smile');
    expect(doneDots()).toBe(4);
    expect(rec.state).toBe('recording'); // nothing is sent before the last movement is seen
    expect(FakeXhr.instances).toHaveLength(0);
    await see(POSES.neutral, 160);
    await see(POSES.smile, 500);

    await advance(600);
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
    expect(meta).toMatchObject({ v: 2, consent: true });
    expect(meta.steps.map((x: { step: string }) => x.step)).toEqual(['side_a', 'side_b', 'up', 'down', 'smile']);
    for (const x of meta.steps as Array<{ step: keyof typeof FACE_CHECK.minGain; startMs: number; endMs: number; gain: number }>) {
      expect(x.gain).toBeGreaterThanOrEqual(FACE_CHECK.minGain[x.step]); // the measured gain is above what the server asks
      expect(x.endMs - x.startMs).toBeGreaterThanOrEqual(FACE_CHECK.holdMs);
    }
    expect(meta.steps[0].startMs).toBeGreaterThanOrEqual(FACE_CHECK.neutralMs); // the neutral pose came first
    expect(meta.durationMs).toBeGreaterThan(meta.steps[4].endMs);
    expect(xhr.headers[FACE_META_HEADER]!.length).toBeLessThanOrEqual(600);

    expect(await screen.findByText(/Sending your video/)).toBeInTheDocument();
    act(() => xhr.progress(512, 2048));
    expect(screen.getByText('25% sent. Keep this page open.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute('value', '0.25');
    act(() => xhr.respond(200, { recorded: true }));
    expect(await screen.findByRole('heading', { name: 'Validation complete' })).toBeInTheDocument();
    expect(screen.getByText(/You can close this page/)).toBeInTheDocument();
    expect(model.detector.close).toHaveBeenCalled(); // the model is not kept once it is done
  });

  it('says so, in its own words, when the check was for an account that is already approved (ADR-0036)', async () => {
    serve({ body: faceSession({ purpose: 'recheck' }) });
    const { u } = await toPreview();
    await record(u);
    await makeEveryMovement();
    await advance(600);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    act(() => FakeXhr.instances[0]!.respond(200, { recorded: true }));
    expect(await screen.findByText(/Your identity is confirmed and withdrawals work as usual again/)).toBeInTheDocument();
    expect(screen.queryByText(/application has a decision/)).toBeNull();
  });

  it('uses MP4 on a browser that only records MP4 (iPhone) and says so in Content-Type', async () => {
    FakeRecorder.supported = ['video/mp4'];
    serve();
    const { u } = await toPreview();
    await toUpload(u);
    expect(FakeRecorder.instances[0]!.options.mimeType).toBe('video/mp4');
    expect(FakeXhr.instances[0]!.headers['content-type']).toBe('video/mp4');
  });

  it('a failed upload keeps the recording and can be sent again while the link works', async () => {
    serve();
    const { u } = await toPreview();
    await toUpload(u);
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
    expect(await screen.findByRole('heading', { name: 'Validation complete' })).toBeInTheDocument();
  });

  it('a recording the server will not take can only be recorded again (a new camera session, no consent asked twice)', async () => {
    serve();
    const { u } = await toPreview();
    await toUpload(u);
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
    await toUpload(u);
    act(() => FakeXhr.instances[0]!.respond(409, {}));
    expect(await screen.findByRole('heading', { name: 'Validation complete' })).toBeInTheDocument();
  });

  it('404 on upload: the link is no longer valid', async () => {
    serve();
    const { u } = await toPreview();
    await toUpload(u);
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
    await makeEveryMovement();
    await advance(600);
    expect(await screen.findByRole('heading', { name: 'The recording failed' })).toBeInTheDocument();
    expect(FakeXhr.instances).toHaveLength(0);
  });
});

describe('the capture page: a movement that is not made is not accepted (ADR-0037)', () => {
  /** The check gave up on a movement: nothing was sent, the recording was thrown away and the camera is still on. */
  const expectDiscarded = () => {
    expect(FakeXhr.instances).toHaveLength(0);
    const rec = FakeRecorder.instances.at(-1)!;
    expect(rec.state).toBe('inactive');
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(false);
  };

  it('a person who does not move is told which movement was not seen, and nothing is ever sent', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await see(POSES.neutral, 1300 + FACE_LIMITS.stepTimeoutSeconds * 1000 + 500);
    expect(await screen.findByRole('heading', { name: 'We could not confirm your movements' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('We did not see you turn to one side. Nothing was sent.');
    expectDiscarded();
    await advance(30_000);
    expect(FakeXhr.instances).toHaveLength(0);
  });

  it('names the movement that was missed: here, the third one (looking up)', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await makeEveryMovement(2);
    await see(POSES.neutral, FACE_LIMITS.stepTimeoutSeconds * 1000 + 200);
    expect(await screen.findByText('We did not see you look up. Nothing was sent.')).toBeInTheDocument();
    expectDiscarded();
  });

  it('turning to the same side twice is not turning to the other side', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await see(POSES.neutral, 1300);
    await see(POSES.side(1), 500);
    await see(POSES.side(1), FACE_LIMITS.stepTimeoutSeconds * 1000 + 200);
    expect(await screen.findByText('We did not see you turn to the other side. Nothing was sent.')).toBeInTheDocument();
  });

  it('every movement but the smile is not enough', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await makeEveryMovement(4);
    await see(POSES.neutral, FACE_LIMITS.stepTimeoutSeconds * 1000 + 200);
    expect(await screen.findByText('We did not see you smile. Nothing was sent.')).toBeInTheDocument();
    expect(FakeXhr.instances).toHaveLength(0);
  });

  it('a face that cannot be read at the start gets its own message', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await see(null, 7_000);
    expect(await screen.findByRole('heading', { name: 'We could not confirm your movements' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('We could not see your face clearly enough. Nothing was sent.');
    expectDiscarded();
  });

  it('"Try again" goes back to getting ready with the camera still on (no new permission) and a fresh check', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await see(POSES.neutral, 1300 + FACE_LIMITS.stepTimeoutSeconds * 1000 + 500);
    await screen.findByRole('heading', { name: 'We could not confirm your movements' });
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Get ready' });
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    await record(u);
    await makeEveryMovement();
    await advance(600);
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(1)); // the second attempt, done properly, is sent
    expect(FakeRecorder.instances).toHaveLength(2);
  });

  it('a model that fails while recording ends the recording: nothing is sent and the camera goes off', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    model.detector.measure.mockImplementation(() => {
      throw new Error('graphics context lost');
    });
    await advance(500);
    expect(await screen.findByRole('heading', { name: 'The movement check could not start' })).toBeInTheDocument();
    expect(FakeXhr.instances).toHaveLength(0);
    expect(camera.streams[0]!.tracks[0]!.stopped).toBe(true);
  });

  it('shows why while the check cannot read the face (and does not count a hidden face as a movement)', async () => {
    serve();
    const { u } = await toPreview();
    await record(u);
    await see(POSES.neutral, 1300);
    await see(null, 600);
    expect(screen.getByText('We cannot see your face. Fit it inside the oval and look at the camera.')).toBeInTheDocument();
    await see(pose({ size: 0.05 }), 300);
    expect(screen.getByText('Move a little closer to the camera.')).toBeInTheDocument();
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
