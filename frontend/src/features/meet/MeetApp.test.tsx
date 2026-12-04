import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session, unauthorized } from '../../test/helpers';
import { inFuture, mockStaffApi, staffSession } from '../../test/admin';
import { CODE, ID_A, ME, chatMessage, joined, locks, peerDto, room, track, type PeerSpec } from './meetHarness';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The meeting page over fake devices and a fake event stream: it runs for real on top of them, for a member of the team and for an invited user. */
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

type Reply = { status?: number; body?: unknown };
type Routes = Record<string, Reply | ((url: URL, body: unknown) => Reply)>;
const OK = { body: { ok: true } };
let tracks: ReturnType<typeof track>[];

/** `who`: the console's session, the platform's, or neither. Anything not listed fails loudly. */
function serve(who: 'staff' | 'guest' | 'none', routes: Routes = {}, staffOver: Parameters<typeof staffSession>[1] = {}) {
  return mockApi((raw, init) => {
    const url = new URL(raw, 'http://localhost');
    const key = `${init.method ?? 'GET'} ${url.pathname}`;
    if (key === 'GET /api/admin/auth/session')
      return who === 'staff' ? { body: staffSession('admin', { stepUpUntil: inFuture(), ...staffOver }) } : unauthorized;
    if (key === 'GET /api/auth/session') return who === 'guest' ? { body: session() } : unauthorized;
    const r = routes[key];
    if (!r) return undefined;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    return typeof r === 'function' ? r(url, body) : r;
  });
}
const PEERS = (...p: PeerSpec[]) => p;
const staffCall = (over = {}, peers: PeerSpec[] = [{ peerId: ID_A, name: 'Ana' }]) => ({
  'POST /api/admin/meet/join': { body: joined(peers, { self: { kind: 'staff', moderator: true, canUpload: true }, host: false, ...over }) },
  [`POST /api/admin/meet/peers/${ME}/state`]: OK,
  [`POST /api/admin/meet/peers/${ME}/leave`]: OK,
  [`POST /api/admin/meet/peers/${ME}/end`]: OK,
  [`POST /api/admin/meet/peers/${ME}/heartbeat`]: OK,
  [`POST /api/admin/meet/peers/${ME}/chat`]: OK,
  [`POST /api/admin/meet/peers/${ME}/lock`]: OK,
});
const guestCall = (over = {}, peers: PeerSpec[] = [{ peerId: ID_A, name: 'Ana', moderator: true }]) => ({
  'POST /api/meet/join': { body: joined(peers, { self: { kind: 'guest', moderator: false, canUpload: false }, host: false, ...over }) },
  [`POST /api/meet/peers/${ME}/state`]: OK,
  [`POST /api/meet/peers/${ME}/leave`]: OK,
  [`POST /api/meet/peers/${ME}/heartbeat`]: OK,
  [`POST /api/meet/peers/${ME}/chat`]: OK,
});
const enter = async (path = `/meet#${CODE}`) => {
  const app = renderApp(path);
  await userEvent.click(await screen.findByRole('button', { name: 'Join now' }));
  await screen.findByRole('toolbar', { name: 'Call controls' });
  return app;
};
const bar = () => screen.getByRole('toolbar', { name: 'Call controls' });
const stream = () => FakeEventSource.all.at(-1)!;

beforeEach(() => {
  FakeEventSource.all = [];
  tracks = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('MediaStream', FakeMediaStream);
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
  const getUserMedia = vi.fn(async (c: MediaStreamConstraints) => {
    const t = [c.audio ? track('audio') : null, c.video ? track('video') : null].filter(Boolean) as ReturnType<typeof track>[];
    tracks.push(...t);
    return new FakeMediaStream(t) as unknown as MediaStream;
  });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia, getDisplayMedia: vi.fn() }, configurable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
});

describe('who is let in', () => {
  it('somebody signed in nowhere is asked to sign in, by either door, and comes back to the same meeting', async () => {
    serve('none');
    renderApp(`/meet#${CODE}`);
    expect(await screen.findByRole('heading', { name: 'Sign in to join' })).toBeInTheDocument();
    const next = encodeURIComponent(`/meet#${CODE}`);
    expect(screen.getByRole('link', { name: 'I have a Cash.ew account' })).toHaveAttribute('href', `/login?next=${next}`);
    expect(screen.getByRole('link', { name: 'I am on the team' })).toHaveAttribute('href', `/admin/login?next=${next}`);
    expect(screen.queryByRole('button', { name: 'Start a meeting' })).not.toBeInTheDocument();
  });

  it('a member of the team starts meetings, joins with a code and sees the ones opened to the team; it shows who they are', async () => {
    serve('staff', { 'GET /api/admin/meet/rooms': { body: { data: [room({ title: 'Daily', participants: 2, names: ['Ana', 'Bia'] })] } } });
    renderApp('/meet');
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting code or link')).toBeInTheDocument();
    expect(await screen.findByText('Daily')).toBeInTheDocument();
    expect(screen.getByText('Sam Reviewer')).toBeInTheDocument();
    expect(screen.getByText('Team')).toBeInTheDocument();
  });

  it("an invited platform user sees only their invitations and the code box: no way to start a meeting, no list of the team's meetings", async () => {
    const m = serve('guest', {
      'GET /api/meet/invitations': {
        body: { data: [{ code: CODE, title: 'Roadmap', host: 'Ana', createdAt: '2026-12-02T10:00:00.000Z' }] },
      },
    });
    renderApp('/meet');
    expect(await screen.findByText('Roadmap')).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting code or link')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a meeting' })).not.toBeInTheDocument();
    expect(screen.queryByText('Open to the team')).not.toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Guest')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.includes('/api/admin/meet'))).toBe(false); // the guest's page never calls the console's door
  });

  it('a platform user with no invitation sees an empty list and can still use a code', async () => {
    serve('guest', { 'GET /api/meet/invitations': { body: { data: [] } } });
    renderApp('/meet');
    expect(await screen.findByText('No invitations right now')).toBeInTheDocument();
  });

  it("an address with a code opens that meeting's lobby; nonsense after the # shows the start page", async () => {
    serve('staff', { 'GET /api/admin/meet/rooms': { body: { data: [] } } });
    const { unmount } = renderApp(`/meet#${CODE}`);
    expect(await screen.findByRole('heading', { name: 'Ready to join?' })).toBeInTheDocument();
    unmount();
    serve('staff', { 'GET /api/admin/meet/rooms': { body: { data: [] } } });
    renderApp('/meet#nonsense');
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
  });

  it('a console account that must still change its password is not let in as the team', async () => {
    serve('staff', {}, { mustChangePassword: true });
    renderApp(`/meet#${CODE}`);
    expect(await screen.findByRole('heading', { name: 'Sign in to join' })).toBeInTheDocument();
    expect(screen.getByText('Your console account needs a new password first.')).toBeInTheDocument();
  });
});

describe('in a call as a guest', () => {
  it("joins through the platform's door with its own CSRF token, sees the team and no moderator tools", async () => {
    const m = serve('guest', guestCall());
    await enter();
    const join = m.calls.find((c) => c.url === '/api/meet/join')!;
    expect(join.body).toEqual({ code: CODE });
    expect(join.headers['x-csrf-token']).toBe('csrf-token-123');
    expect(within(bar()).queryByRole('button', { name: 'Invite people' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End for everyone' })).not.toBeInTheDocument();
    expect(FakeEventSource.all.at(-1)!.url).toBe(`/api/meet/peers/${ME}/events`);
    await userEvent.click(within(bar()).getByRole('button', { name: 'People' }));
    const people = await screen.findByRole('region', { name: 'People' });
    expect(within(people).getByText('Admin')).toBeInTheDocument(); // Ana
    expect(screen.queryByRole('group', { name: 'Lock for everybody' })).not.toBeInTheDocument();
  });

  it('what an administrator locked is explained, and its button cannot be used', async () => {
    serve('guest', guestCall({ locks: locks({ all: ['audio', 'screen'] }) }));
    await enter();
    expect(screen.getByText('Your microphone is locked by an administrator.')).toBeInTheDocument();
    expect(screen.getByText('Screen sharing is locked for you by an administrator.')).toBeInTheDocument();
    expect(within(bar()).getByRole('button', { name: 'Your microphone is locked by an administrator.' })).toBeDisabled();
    expect(within(bar()).getByRole('button', { name: 'Turn off camera' })).toBeEnabled();
  });

  it('a lock that arrives during the call switches the microphone off and tells the person', async () => {
    serve('guest', guestCall());
    await enter();
    expect(within(bar()).getByRole('button', { name: 'Turn off microphone' })).toBeInTheDocument();
    stream().emit('locks', { locks: locks({ peers: { [ME]: ['audio', 'video'] } }) });
    expect(await screen.findByText('Your camera is locked by an administrator.')).toBeInTheDocument();
    await waitFor(() =>
      expect(within(bar()).getByRole('button', { name: 'Your microphone is locked by an administrator.' })).toBeDisabled(),
    );
    expect(tracks.filter((x) => x.stopped).length).toBeGreaterThan(0); // the camera was let go
    stream().emit('locks', { locks: locks() });
    await waitFor(() => expect(within(bar()).getByRole('button', { name: 'Turn on microphone' })).toBeEnabled());
  });

  it('the host ending the meeting tells the guest on the start page', async () => {
    serve('guest', { ...guestCall(), 'GET /api/meet/invitations': { body: { data: [] } } });
    await enter();
    stream().emit('closed', { reason: 'ended' });
    expect(await screen.findByText('The meeting was ended by an administrator or by the person who started it.')).toBeInTheDocument();
  });

  it('with an "ended" notice on screen, a link to ANOTHER meeting opens its lobby and the notice goes; the dead meeting\'s own link does not reopen', async () => {
    serve('guest', { ...guestCall(), 'GET /api/meet/invitations': { body: { data: [] } } });
    const { router } = await enter();
    stream().emit('closed', { reason: 'ended' });
    expect(await screen.findByText('The meeting was ended by an administrator or by the person who started it.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.hash).toBe('')); // the address stops pointing at the dead meeting
    await router.navigate({ pathname: '/meet', hash: `#${CODE}` }); // somebody pastes the same dead link: it is the meeting that ended
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    expect(screen.queryByRole('heading', { name: 'Ready to join?' })).not.toBeInTheDocument();
    await router.navigate({ pathname: '/meet', hash: '#zzzz-zzzz-zzzz-zzzz' }); // another meeting
    expect(await screen.findByRole('heading', { name: 'Ready to join?' })).toBeInTheDocument();
    expect(screen.queryByText('The meeting was ended by an administrator or by the person who started it.')).not.toBeInTheDocument();
  });

  it('leaving returns to the invitations and drops the code from the address', async () => {
    const m = serve('guest', { ...guestCall(), 'GET /api/meet/invitations': { body: { data: [] } } });
    const { router } = await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Leave the meeting' }));
    expect(await screen.findByText('No invitations right now')).toBeInTheDocument();
    expect(router.state.location.hash).toBe('');
    expect(m.calls.some((c) => c.url.endsWith('/leave'))).toBe(true);
    expect(tracks.every((t) => t.stopped)).toBe(true);
  });
});

describe('in a call as an administrator', () => {
  it('sees the locks for everybody and for each person, and a click sends the lock', async () => {
    const m = serve('staff', staffCall({}, PEERS({ peerId: ID_A, name: 'Gabi', kind: 'guest' })));
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'People' }));
    const all = await screen.findByRole('group', { name: 'Lock for everybody' });
    await userEvent.click(within(all).getByRole('button', { name: 'Lock everyone’s microphone' }));
    await waitFor(() =>
      expect(m.calls.find((c) => c.url.endsWith('/lock'))?.body).toEqual({ target: 'all', caps: ['audio'], locked: true }),
    );
    const person = screen.getByRole('group', { name: 'Locks for Gabi' });
    await userEvent.click(within(person).getByRole('button', { name: 'Lock the chat of Gabi' }));
    await waitFor(() =>
      expect(m.calls.filter((c) => c.url.endsWith('/lock')).at(-1)?.body).toEqual({ target: ID_A, caps: ['chat'], locked: true }),
    );
  });

  it('shows what is locked as pressed, and offers to unlock', async () => {
    serve(
      'staff',
      staffCall({ locks: locks({ all: ['video'], peers: { [ID_A]: ['audio'] } }) }, PEERS({ peerId: ID_A, name: 'Gabi', kind: 'guest' })),
    );
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'People' }));
    expect(await screen.findByRole('button', { name: 'Unlock everyone’s camera' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Unlock the microphone of Gabi' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Lock the screen sharing of Gabi' })).toHaveAttribute('aria-pressed', 'false');
    // an administrator has no switches (they cannot be locked)
    stream().emit('peer_joined', { peer: peerDto({ peerId: 'c'.repeat(32), name: 'Other Admin', moderator: true }) });
    expect((await screen.findAllByText('Other Admin')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('group', { name: 'Locks for Other Admin' })).not.toBeInTheDocument();
  });

  it('can end the meeting for everybody even without having started it, after a confirmation', async () => {
    const m = serve('staff', staffCall());
    await enter();
    await userEvent.click(screen.getByRole('button', { name: 'End for everyone' }));
    const dialog = await screen.findByRole('dialog', { name: 'End the meeting for everyone?' });
    expect(m.calls.some((c) => c.url.endsWith('/end'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'End for everyone' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/end'))).toBe(true));
    expect(await screen.findByRole('button', { name: 'Start a meeting' })).toBeInTheDocument();
  });

  it('invites named people (search, choose, send) and is told what happened', async () => {
    const m = serve('staff', {
      ...staffCall(),
      'GET /api/admin/meet/invitees': { body: { data: [{ userId: 'usr_aaaaaaaaaaaa', name: 'Nina Invited', email: 'nina@example.com' }] } },
      [`POST /api/admin/meet/peers/${ME}/invite`]: { body: { all: false, invited: 1, emailed: 1 } },
    });
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Invite people' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite people' });
    expect(within(dialog).getByText(CODE)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Find a user by name or e-mail'), 'nina');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /Nina Invited/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Send 1 invitation/ }));
    expect(await within(dialog).findByText(/1 invited\. Each person got an e-mail/)).toBeInTheDocument();
    expect(m.calls.find((c) => c.url.endsWith('/invite'))!.body).toEqual({ userIds: ['usr_aaaaaaaaaaaa'] });
    expect(m.calls.find((c) => c.url.includes('/invitees'))!.url).toContain('q=nina');
  });

  it('inviting everybody asks first, warns what it does, and only then sends', async () => {
    const m = serve('staff', {
      ...staffCall(),
      [`POST /api/admin/meet/peers/${ME}/invite`]: { body: { all: true, invited: 0, emailed: 0 } },
    });
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Invite people' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite people' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Invite every user' }));
    expect(within(dialog).getByText(/every dashboard gets a notice/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/invite'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, invite everybody' }));
    expect(await within(dialog).findByText(/Everybody who is signed in can join now/)).toBeInTheDocument();
    expect(m.calls.find((c) => c.url.endsWith('/invite'))!.body).toEqual({ all: true });
  });

  it('a refused invitation is said, not hidden', async () => {
    serve('staff', {
      ...staffCall(),
      'GET /api/admin/meet/invitees': { body: { data: [{ userId: 'usr_aaaaaaaaaaaa', name: 'Nina Invited', email: 'nina@example.com' }] } },
      [`POST /api/admin/meet/peers/${ME}/invite`]: {
        status: 409,
        body: { error: { code: 'conflict', message: 'This meeting has the most invitations it can have.' } },
      },
    });
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Invite people' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite people' });
    await userEvent.type(within(dialog).getByLabelText('Find a user by name or e-mail'), 'nina');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /Nina Invited/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Send 1 invitation/ }));
    expect(await within(dialog).findByText('This meeting has the most invitations it can have.')).toBeInTheDocument();
  });
});

describe('the chat', () => {
  it('writes a line (sent as text), shows what others write as TEXT, and counts what arrives while it is closed', async () => {
    const m = serve('guest', guestCall({ chat: [chatMessage({ id: 1, text: 'welcome' })] }));
    await enter();
    stream().emit('chat', { message: chatMessage({ id: 2, text: '<img src=x onerror=alert(1)>' }) });
    expect(await within(bar()).findByLabelText('1 unread')).toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Chat' }));
    const chat = await screen.findByRole('region', { name: 'Chat' });
    expect(within(chat).getByText('welcome')).toBeInTheDocument();
    expect(within(chat).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument(); // text, not markup
    expect(chat.querySelector('img')).toBeNull();
    expect(within(bar()).queryByLabelText(/unread/)).not.toBeInTheDocument(); // reading it cleared the count
    await userEvent.type(within(chat).getByLabelText('Write a message'), '  hello team  ');
    await userEvent.click(within(chat).getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(m.calls.find((c) => c.url.endsWith('/chat'))?.body).toEqual({ text: 'hello team' }));
    await waitFor(() => expect(within(chat).getByLabelText('Write a message')).toHaveValue(''));
  });

  it('a locked chat is disabled with the reason; and when the server refuses a line, the person reads why', async () => {
    serve('guest', guestCall({ locks: locks({ all: ['chat'] }) }));
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Chat' }));
    const chat = await screen.findByRole('region', { name: 'Chat' });
    expect(within(chat).getByLabelText('Write a message')).toBeDisabled();
    expect(within(chat).getByText('The chat is locked for you by an administrator.')).toBeInTheDocument();
  });

  it("shows the server's refusal (too fast) and keeps what was typed", async () => {
    serve('guest', {
      ...guestCall(),
      [`POST /api/meet/peers/${ME}/chat`]: {
        status: 429,
        body: { error: { code: 'rate_limited', message: 'You are sending messages too fast. Wait a moment.' } },
      },
    });
    await enter();
    await userEvent.click(within(bar()).getByRole('button', { name: 'Chat' }));
    const chat = await screen.findByRole('region', { name: 'Chat' });
    await userEvent.type(within(chat).getByLabelText('Write a message'), 'fast');
    await userEvent.click(within(chat).getByRole('button', { name: 'Send message' }));
    expect(await within(chat).findByText('You are sending messages too fast. Wait a moment.')).toBeInTheDocument();
    expect(within(chat).getByLabelText('Write a message')).toHaveValue('fast');
  });
});

describe('the console', () => {
  it("opens Meet in a NEW tab (so the call does not depend on the console's tab), safely, for every role", async () => {
    mockStaffApi({
      'GET /api/admin/auth/session': { body: staffSession('support', { stepUpUntil: inFuture() }) },
      'GET /api/admin/payments': { body: { data: [], nextCursor: null } },
    });
    renderApp('/admin/payments');
    const nav = await screen.findByRole('navigation', { name: 'Staff console' });
    const link = within(nav).getByRole('link', { name: /Meet/ });
    expect(link).toHaveAttribute('href', '/meet');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toMatch(/noopener/);
    expect(within(link).getByText('(opens in a new tab)')).toBeInTheDocument();
  });

  it('has no Meet page of its own any more: /admin/meet is the console\'s "not found"', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': { body: staffSession('support', { stepUpUntil: inFuture() }) } });
    renderApp('/admin/meet');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});
