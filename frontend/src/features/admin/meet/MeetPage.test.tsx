import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../../test/helpers';
import { apiError, inFuture, mockStaffApi, staffSession, type Routes } from '../../../test/admin';
import { CODE, ID_A, ME, joined, room, track } from './meetHarness';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The browser's devices and its event stream, faked: the page runs for real on top of them. */
class FakeEventSource {
  static all: FakeEventSource[] = [];
  readyState = 1;
  onopen: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(e: { data: string }) => void>>();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(t: string, fn: (e: { data: string }) => void) {
    this.listeners.set(t, [...(this.listeners.get(t) ?? []), fn]);
  }
  close() {
    this.closed = true;
  }
  emit(t: string, data: unknown) {
    for (const fn of this.listeners.get(t) ?? []) fn({ data: JSON.stringify(data) });
  }
}
class FakeMediaStream {
  constructor(private readonly t: unknown[] = []) {}
  getTracks() {
    return this.t;
  }
  getAudioTracks() {
    return this.t.filter((x) => (x as { kind: string }).kind === 'audio');
  }
  getVideoTracks() {
    return this.t.filter((x) => (x as { kind: string }).kind === 'video');
  }
}

const session = (role: 'admin' | 'support' = 'support') => ({ body: staffSession(role, { stepUpUntil: inFuture() }) });
const base = (extra: Routes = {}, role: 'admin' | 'support' = 'support'): Routes => ({
  'GET /api/admin/auth/session': session(role),
  'GET /api/admin/meet/rooms': { body: { data: [] } },
  ...extra,
});
let devices: { getUserMedia: ReturnType<typeof vi.fn>; getDisplayMedia: ReturnType<typeof vi.fn> };
let tracks: ReturnType<typeof track>[];

beforeEach(() => {
  FakeEventSource.all = [];
  tracks = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('MediaStream', FakeMediaStream);
  // Enough of a connection for the page to build one; the real handshake is tested in peerLink.test.ts and in a real browser.
  vi.stubGlobal(
    'RTCPeerConnection',
    class {
      onicecandidate = null;
      ontrack = null;
      onconnectionstatechange = null;
      onnegotiationneeded = null;
      addTransceiver() {
        return { sender: { replaceTrack: async () => undefined } };
      }
      getTransceivers() {
        return [];
      }
      getSenders() {
        return [];
      }
      close() {}
    },
  );
  devices = {
    getUserMedia: vi.fn(async (c: MediaStreamConstraints) => {
      const t = [c.audio ? track('audio') : null, c.video ? track('video') : null].filter(Boolean) as ReturnType<typeof track>[];
      tracks.push(...t);
      return new FakeMediaStream(t) as unknown as MediaStream;
    }),
    getDisplayMedia: vi.fn(),
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
});

describe('the section', () => {
  it('every member has it in the menu, whatever their role, and it opens the start page', async () => {
    for (const role of ['support', 'admin'] as const) {
      mockStaffApi(base({}, role));
      const { unmount } = renderApp('/admin/meet');
      expect(await screen.findByRole('heading', { name: 'Meet' })).toBeInTheDocument();
      const nav = screen.getByRole('navigation', { name: 'Staff console' });
      expect(within(nav).getByRole('link', { name: 'Meet' })).toHaveAttribute('aria-current', 'page');
      expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
      unmount();
    }
  });

  it('lists the meetings opened to the team, with who is in them, and a full one cannot be joined', async () => {
    mockStaffApi(
      base({
        'GET /api/admin/meet/rooms': {
          body: {
            data: [
              room({ title: 'Daily', code: CODE, host: 'Ana', participants: 2, names: ['Ana', 'Bia'] }),
              room({ title: 'Review', code: 'zzzz-zzzz-zzzz-zzzz', participants: 6, names: ['A', 'B', 'C', 'D', 'E', 'F'], full: true }),
            ],
          },
        },
      }),
    );
    renderApp('/admin/meet');
    await screen.findByText('Daily');
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.meet-list > li'));
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Daily')).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Started by Ana/)).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('button', { name: 'Join' })).toBeEnabled();
    expect(within(rows[1]!).getByRole('button', { name: 'Join' })).toBeDisabled();
    expect(within(rows[1]!).getByText('Full')).toBeInTheDocument();
  });
});

describe('starting and joining', () => {
  it('starts a meeting with the title and the "show to the team" choice, then opens its lobby with the code and the camera', async () => {
    const m = mockStaffApi(base({ 'POST /api/admin/meet/rooms': { body: room({ title: 'Planning', listed: true }) } }));
    renderApp('/admin/meet');
    await userEvent.type(await screen.findByLabelText('Title (optional)'), 'Planning');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show it to the whole team' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start a meeting' }));
    const call = await waitFor(() => {
      const c = m.calls.find((x) => x.url.endsWith('/meet/rooms') && x.method === 'POST');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(call.body).toEqual({ title: 'Planning', listed: true });
    expect(call.headers['x-csrf-token']).toBe('staff-csrf-1');
    expect(await screen.findByRole('heading', { name: 'Ready to join?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting code')).toHaveTextContent(CODE);
    expect(devices.getUserMedia).toHaveBeenCalled();
  });

  it('a refusal to start is said, and nothing opens', async () => {
    mockStaffApi(
      base({ 'POST /api/admin/meet/rooms': apiError(409, 'conflict', 'You already have the most meetings open at once. End one first.') }),
    );
    renderApp('/admin/meet');
    await userEvent.click(await screen.findByRole('button', { name: 'Start a meeting' }));
    expect((await screen.findAllByText(/most meetings open at once/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: 'Ready to join?' })).not.toBeInTheDocument();
  });

  it('joins with a pasted link or a code in capitals, and refuses what is not a code', async () => {
    mockStaffApi(base());
    renderApp('/admin/meet');
    const input = await screen.findByLabelText('Meeting code or link');
    await userEvent.type(input, 'not a code');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/That is not a meeting code/)).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, `https://cashew.example/admin/meet#${CODE.toUpperCase()}`);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Ready to join?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting code')).toHaveTextContent(CODE);
  });

  it("opening a link goes straight to that meeting's lobby", async () => {
    mockStaffApi(base());
    renderApp(`/admin/meet#${CODE}`);
    expect(await screen.findByRole('heading', { name: 'Ready to join?' })).toBeInTheDocument();
  });

  it('a link that points at nothing valid just shows the start page', async () => {
    mockStaffApi(base());
    renderApp('/admin/meet#nonsense');
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ready to join?' })).not.toBeInTheDocument();
  });
});

describe('the lobby', () => {
  it('explains a camera that is blocked and still lets the person join', async () => {
    devices.getUserMedia.mockImplementation(async (c: MediaStreamConstraints) => {
      if (c.video) throw Object.assign(new Error('x'), { name: 'NotAllowedError' });
      return new FakeMediaStream([track('audio')]) as unknown as MediaStream;
    });
    mockStaffApi(base());
    renderApp(`/admin/meet#${CODE}`);
    expect(await screen.findByText('Camera blocked. Allow it in the address bar to be seen.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join now' })).toBeEnabled();
  });

  it('a browser with no camera support at all (an insecure address) says so', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    mockStaffApi(base());
    renderApp(`/admin/meet#${CODE}`);
    expect(await screen.findByText(/cannot use the camera here/)).toBeInTheDocument();
    expect(screen.getByText(/cannot use the microphone here/)).toBeInTheDocument();
  });

  it("shows the server's refusal to join (a full meeting) and stays in the lobby", async () => {
    mockStaffApi(base({ 'POST /api/admin/meet/join': apiError(409, 'conflict', 'This meeting is full.') }));
    renderApp(`/admin/meet#${CODE}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Join now' }));
    expect(await screen.findByText('This meeting is full.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ready to join?' })).toBeInTheDocument();
  });

  it('"Back" leaves without joining and lets the devices go', async () => {
    const m = mockStaffApi(base());
    renderApp(`/admin/meet#${CODE}`);
    await screen.findByRole('heading', { name: 'Ready to join?' });
    await waitFor(() => expect(tracks).toHaveLength(2));
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
    expect(tracks.every((t) => t.stopped)).toBe(true);
    expect(m.calls.some((c) => c.url.endsWith('/meet/join'))).toBe(false);
  });
});

describe('in a call', () => {
  const inCall = (extra: Routes = {}) =>
    mockStaffApi(
      base({
        'POST /api/admin/meet/join': { body: joined([{ peerId: ID_A, name: 'Ana' }], { host: false }) },
        [`POST /api/admin/meet/peers/${ME}/state`]: { body: { ok: true } },
        [`POST /api/admin/meet/peers/${ME}/leave`]: { body: { ok: true } },
        [`POST /api/admin/meet/peers/${ME}/end`]: { body: { ok: true } },
        [`POST /api/admin/meet/peers/${ME}/heartbeat`]: { body: { ok: true } },
        ...extra,
      }),
    );
  const enter = async () => {
    renderApp(`/admin/meet#${CODE}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Join now' }));
    await screen.findByRole('toolbar', { name: 'Call controls' });
  };

  it('opens the stream of the place it got, shows everybody, and says what is on', async () => {
    const m = inCall();
    await enter();
    expect(FakeEventSource.all.at(-1)!.url).toBe(`/api/admin/meet/peers/${ME}/events`);
    const grid = screen.getByRole('list', { name: 'People in the meeting' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(within(grid).getByText('Sam Reviewer (you)')).toBeInTheDocument();
    expect(within(grid).getByText('Ana')).toBeInTheDocument();
    expect(await screen.findByText(/people|2 in this meeting/)).toBeInTheDocument();
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/state'))).toBe(true));
    expect(m.calls.find((c) => c.url.endsWith('/state'))!.body).toEqual({ audio: true, video: true, screen: false });
  });

  it('the microphone and camera buttons switch and the others are told; the buttons say what they will do', async () => {
    const m = inCall();
    await enter();
    const bar = screen.getByRole('toolbar', { name: 'Call controls' });
    await userEvent.click(within(bar).getByRole('button', { name: 'Turn off microphone' }));
    expect(await within(bar).findByRole('button', { name: 'Turn on microphone' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(within(bar).getByRole('button', { name: 'Turn off camera' }));
    expect(await within(bar).findByRole('button', { name: 'Turn on camera' })).toBeInTheDocument();
    await waitFor(() => {
      const states = m.calls.filter((c) => c.url.endsWith('/state')).map((c) => c.body);
      expect(states.at(-1)).toEqual({ audio: false, video: false, screen: false });
    });
  });

  it('shows who has the microphone off', async () => {
    inCall({
      'POST /api/admin/meet/join': { body: joined([{ peerId: ID_A, name: 'Ana', state: { audio: false, video: false, screen: false } }]) },
    });
    await enter();
    const ana = within(screen.getByRole('list', { name: 'People in the meeting' }))
      .getByText('Ana')
      .closest('.meet-tile')!;
    expect(within(ana as HTMLElement).getByLabelText('Microphone off')).toBeInTheDocument();
  });

  it('somebody who arrives and leaves appears and disappears', async () => {
    inCall();
    await enter();
    const es = FakeEventSource.all.at(-1)!;
    es.emit('peer_joined', { peer: { peerId: 'c'.repeat(32), name: 'Caio', state: { audio: true, video: false, screen: false } } });
    expect(await screen.findByText('Caio')).toBeInTheDocument();
    es.emit('peer_left', { peerId: 'c'.repeat(32) });
    await waitFor(() => expect(screen.queryByText('Caio')).not.toBeInTheDocument());
  });

  it('leaving tells the server, lets every device go, and returns to the start page', async () => {
    const m = inCall();
    await enter();
    await userEvent.click(screen.getByRole('button', { name: 'Leave the meeting' }));
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/leave'))).toBe(true);
    expect(tracks.every((t) => t.stopped)).toBe(true);
    expect(FakeEventSource.all.at(-1)!.closed).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Ready to join?' })).not.toBeInTheDocument(); // the code left the address: no second lobby
  });

  it('only the person who started it can end it for everybody, after a confirmation', async () => {
    const m = inCall({ 'POST /api/admin/meet/join': { body: joined([], { host: true }) } });
    await enter();
    await userEvent.click(screen.getByRole('button', { name: 'End for everyone' }));
    const dialog = await screen.findByRole('dialog', { name: 'End the meeting for everyone?' });
    expect(m.calls.some((c) => c.url.endsWith('/end'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'End for everyone' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/end'))).toBe(true));
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
  });

  it('a guest has no "End for everyone"', async () => {
    inCall();
    await enter();
    expect(screen.queryByRole('button', { name: 'End for everyone' })).not.toBeInTheDocument();
  });

  it('when the host ends it, the person is told why on the start page', async () => {
    inCall();
    await enter();
    FakeEventSource.all.at(-1)!.emit('closed', { reason: 'ended' });
    expect(await screen.findByText('The meeting was ended by the person who started it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
    expect(tracks.every((t) => t.stopped)).toBe(true);
  });

  it('opening another section keeps the call and shows the bar that leads back to it; leaving there hangs up', async () => {
    const m = inCall({
      'GET /api/admin/overview': {
        body: {
          merchants: { total: 0, verified: 0, newLast7Days: 0, blocked: 0 },
          queues: { verificationsPending: 0, payoutAccountsInReview: 0, withdrawalsOpen: 0 },
          volume30d: [],
          series30d: [],
        },
      },
    });
    await enter();
    const nav = screen.getByRole('navigation', { name: 'Staff console' });
    // `support` has no Overview: go to a section it has through the menu.
    await userEvent.click(within(nav).getByRole('link', { name: 'Payments' }));
    const dock = await screen.findByRole('region', { name: 'Meeting in progress' });
    expect(within(dock).getByRole('link')).toHaveAttribute('href', `/admin/meet#${CODE}`);
    expect(FakeEventSource.all.at(-1)!.closed).toBe(false); // the call is still on
    await userEvent.click(within(dock).getByRole('button', { name: 'Leave the meeting' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Meeting in progress' })).not.toBeInTheDocument());
    expect(m.calls.some((c) => c.url.endsWith('/leave'))).toBe(true);
    expect(tracks.every((t) => t.stopped)).toBe(true);
  });
});

describe('a signed-out visitor with a meeting link', () => {
  it('is sent to sign in and comes back to the same meeting', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': { status: 401, body: { error: { code: 'unauthorized', message: 'Please sign in.' } } } });
    const { router } = renderApp(`/admin/meet#${CODE}`);
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/login'));
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(`/admin/meet#${CODE}`);
  });
});
