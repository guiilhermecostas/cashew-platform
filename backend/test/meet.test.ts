import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEET_LIMITS, MeetJoinedSchema, MeetRoomSchema, type MeetEvent } from '@cashew/shared';
import { StaffSessionService } from '../src/modules/admin/session.js';
import { Client, makeApp, ORIGIN, signedUp, type TestCtx } from './helpers.js';
import { makeStaff, staffClient, staffLogin, type TestStaff } from './admin-helpers.js';

/** Meet in the staff console (ADR-0038), over HTTP: who may use it, what the stream carries, what is passed on and what is NOT. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const BASE = '/api/admin/meet';
const offer = { kind: 'description', type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1' };
const candidate = { kind: 'candidate', candidate: 'candidate:1 1 udp 2122260223 10.0.0.2 54321 typ host', sdpMid: '0', sdpMLineIndex: 0 };

const start = async (c: Client, body: object = {}) => {
  const r = await c.post(`${BASE}/rooms`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { code: string };
};
const join = async (c: Client, code: string) => {
  const r = await c.post(`${BASE}/join`, { code });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return MeetJoinedSchema.parse(r.body);
};

/** An open event stream, read the way a browser does. `frames` fills as events arrive. */
async function listen(c: Client, peerId: string, lastEventId?: number) {
  const res = await t.app.inject({
    method: 'GET',
    url: `${BASE}/peers/${peerId}/events`,
    headers: { cookie: c.cookie!, ...(lastEventId ? { 'last-event-id': String(lastEventId) } : {}) },
    payloadAsStream: true,
  });
  // The JSON of a frame is read freely by the tests below (each asserts the exact shape it expects).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const frames: Array<{ id: number; event: MeetEvent['event']; data: any }> = [];
  let raw = '';
  let ended = false;
  const stream = res.stream();
  stream.on('data', (chunk: Buffer) => {
    raw += chunk.toString('utf8');
    for (let i = raw.indexOf('\n\n'); i >= 0; i = raw.indexOf('\n\n')) {
      const block = raw.slice(0, i);
      raw = raw.slice(i + 2);
      const id = /^id: (\d+)$/m.exec(block);
      const ev = /^event: (\w+)$/m.exec(block);
      const data = /^data: (.*)$/m.exec(block);
      if (id && ev && data) frames.push({ id: Number(id[1]), event: ev[1] as MeetEvent['event'], data: JSON.parse(data[1]!) });
    }
  });
  stream.on('end', () => (ended = true));
  const waitFor = async (pred: () => boolean, ms = 3000) => {
    const until = Date.now() + ms;
    while (!pred()) {
      if (Date.now() > until) throw new Error(`timed out; got ${JSON.stringify(frames)}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    res,
    frames,
    waitFor,
    ended: () => ended,
    closeFrom: (name: string) => frames.filter((f) => f.event === name),
    stop: () => stream.destroy(),
  };
}
const post = (c: Client, peerId: string, what: string, body: object = {}) => c.post(`${BASE}/peers/${peerId}/${what}`, body);

describe('who may use it', () => {
  it('every signed-in member, whatever their role (it holds no merchant data), nobody else', async () => {
    for (const role of ['support', 'reviewer', 'admin'] as const) {
      const s = await staffClient(t, role);
      expect((await s.c.get(`${BASE}/rooms`)).status, role).toBe(200);
      expect((await s.c.post(`${BASE}/rooms`, {})).status, role).toBe(200);
    }
    const custom = await makeStaff(t, 'custom', { permissions: ['payments:read'] });
    const { c } = await staffLogin(t, custom);
    expect((await c.post(`${BASE}/rooms`, {})).status).toBe(200);
  });

  it('signed out, a merchant session, and a member who must still replace a temporary password: refused', async () => {
    const anon = new Client(t.app);
    expect((await anon.get(`${BASE}/rooms`)).status).toBe(401);
    expect((await anon.post(`${BASE}/join`, { code: 'aaaa-aaaa-aaaa-aaaa' })).status).toBe(401);
    expect((await post(anon, 'a'.repeat(32), 'signal', {})).status).toBe(401);
    const merchant = await signedUp(t);
    expect((await merchant.c.get(`${BASE}/rooms`)).status).toBe(401);
    const temp = await makeStaff(t, 'support', { temporary: true });
    const { c } = await staffLogin(t, temp);
    const r = await c.get(`${BASE}/rooms`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('password_change_required');
  });

  it("a state-changing call needs the CSRF token and the console's own origin", async () => {
    const { c } = await staffClient(t, 'support');
    const bare = await t.app.inject({ method: 'POST', url: `${BASE}/rooms`, headers: { cookie: c.cookie!, origin: ORIGIN }, payload: {} });
    expect(bare.statusCode).toBe(403);
    expect(JSON.parse(bare.body).error.code).toBe('csrf_invalid');
    const foreign = await t.app.inject({
      method: 'POST',
      url: `${BASE}/rooms`,
      headers: { cookie: c.cookie!, origin: 'https://evil.example', 'x-csrf-token': c.csrf! },
      payload: {},
    });
    expect(foreign.statusCode).toBe(403);
  });
});

describe('starting and joining', () => {
  it('start, then join by the code in the body: the code is in no URL', async () => {
    const { c } = await staffClient(t, 'support');
    const room = MeetRoomSchema.parse((await c.post(`${BASE}/rooms`, { title: '  Daily  ' })).body);
    expect(room.title).toBe('Daily');
    expect(room.participants).toBe(0);
    const joined = await join(c, room.code);
    expect(joined.host).toBe(true);
    expect(joined.peers).toEqual([]);
    expect(joined.room.participants).toBe(1);
    expect(joined.iceServers).toEqual([{ urls: ['stun:stun.cloudflare.com:3478'] }]);
    const other = await staffClient(t, 'admin');
    const second = await join(other.c, room.code);
    expect(second.host).toBe(false);
    expect(second.peers.map((p) => p.name)).toEqual([expect.any(String)]);
    expect(second.peers[0]!.peerId).toBe(joined.peerId);
  });

  it('bad input is a 400, an unknown or a closed meeting is a 404, a full one is a 409', async () => {
    const { c } = await staffClient(t, 'support');
    expect((await c.post(`${BASE}/join`, { code: 'nope' })).status).toBe(400);
    expect((await c.post(`${BASE}/join`, {})).status).toBe(400);
    expect((await c.post(`${BASE}/join`, { code: 'aaaa-aaaa-aaaa-aaaa', extra: 1 })).status).toBe(400);
    expect((await c.post(`${BASE}/join`, { code: 'aaaa-aaaa-aaaa-aaaa' })).status).toBe(404);
    expect((await c.post(`${BASE}/rooms`, { title: 'x'.repeat(MEET_LIMITS.titleMax + 1) })).status).toBe(400);
    expect((await c.post(`${BASE}/rooms`, { title: 'a\nb' })).status).toBe(400);
    expect((await c.post(`${BASE}/rooms`, { listed: 'yes' })).status).toBe(400);
    const { code } = await start(c);
    for (let i = 0; i < MEET_LIMITS.maxParticipants; i++) await join((await staffClient(t, 'support')).c, code);
    expect((await (await staffClient(t, 'support')).c.post(`${BASE}/join`, { code })).status).toBe(409);
  });

  it('only listed meetings show to the team, with who is in them', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'reviewer');
    const open = await start(a.c, { title: 'Open house', listed: true });
    const closed = await start(a.c, { title: 'Private chat' });
    await join(a.c, open.code);
    const list = (await b.c.get(`${BASE}/rooms`)).body.data as Array<{ code: string; title: string; names: string[] }>;
    expect(list.find((r) => r.code === open.code)?.names).toEqual([expect.any(String)]);
    expect(list.some((r) => r.code === closed.code)).toBe(false);
  });

  it('is audited without the code', async () => {
    const a = await staffClient(t, 'support');
    const { code } = await start(a.c, { listed: true });
    const j = await join(a.c, code);
    await post(a.c, j.peerId, 'end');
    const rows = await t.db.all<{ type: string; meta: string | null }>(
      "SELECT type, meta FROM audit_log WHERE type LIKE 'admin.meet.%' AND meta LIKE ? ORDER BY id",
      `%${a.staff.id}%`,
    );
    expect(rows.map((r) => r.type)).toEqual(['admin.meet.created', 'admin.meet.joined', 'admin.meet.ended']);
    for (const r of rows) {
      expect(r.meta).not.toContain(code);
      expect(JSON.parse(r.meta!).staffId).toBe(a.staff.id);
    }
  });
});

describe('the event stream', () => {
  it('opens as an event stream, with the headers of the app, and carries what happens', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const sa = await listen(a.c, ja.peerId);
    expect(sa.res.statusCode).toBe(200);
    expect(sa.res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(sa.res.headers['cache-control']).toContain('no-store');
    expect(sa.res.headers['x-accel-buffering']).toBe('no');
    expect(sa.res.headers['x-content-type-options']).toBe('nosniff');
    expect(sa.res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(sa.res.headers['x-robots-tag']).toContain('noindex');

    const jb = await join(b.c, code);
    await sa.waitFor(() => sa.closeFrom('peer_joined').length === 1);
    expect(sa.closeFrom('peer_joined')[0]!.data.peer.peerId).toBe(jb.peerId);

    const sb = await listen(b.c, jb.peerId);
    expect((await post(a.c, ja.peerId, 'state', { audio: true, video: false, screen: false })).status).toBe(200);
    await sb.waitFor(() => sb.closeFrom('peer_state').length === 1);
    expect(sb.closeFrom('peer_state')[0]!.data).toEqual({ peerId: ja.peerId, state: { audio: true, video: false, screen: false } });
    sa.stop();
    sb.stop();
  });

  it('passes a handshake to the person it is for, stamped by the server', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const jb = await join(b.c, code);
    const sa = await listen(a.c, ja.peerId);
    const sb = await listen(b.c, jb.peerId);
    const sent = await post(b.c, jb.peerId, 'signal', {
      messages: [
        { to: ja.peerId, signal: offer },
        { to: ja.peerId, signal: candidate },
      ],
    });
    expect(sent.status).toBe(200);
    await sa.waitFor(() => sa.closeFrom('signal').length === 2);
    expect(sa.closeFrom('signal').map((f) => [f.data.from, f.data.signal.kind])).toEqual([
      [jb.peerId, 'description'],
      [jb.peerId, 'candidate'],
    ]);
    expect(sb.closeFrom('signal')).toHaveLength(0);
    sa.stop();
    sb.stop();
  });

  it('replays what a stream missed when it comes back with Last-Event-ID', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const jb = await join(b.c, code);
    const first = await listen(a.c, ja.peerId);
    await post(b.c, jb.peerId, 'state', { audio: true, video: true, screen: false });
    await first.waitFor(() => first.frames.length === 2); // peer_joined, peer_state
    first.stop();
    await post(b.c, jb.peerId, 'state', { audio: false, video: true, screen: false });
    const again = await listen(a.c, ja.peerId, 2);
    await again.waitFor(() => again.frames.length >= 1);
    expect(again.frames.map((f) => [f.id, f.event])).toEqual([[3, 'peer_state']]);
    again.stop();
  });

  it("is nobody else's: another member, a bad id and a gone place are all the same 404", async () => {
    const a = await staffClient(t, 'support');
    const eve = await staffClient(t, 'admin');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    for (const [c, id] of [
      [eve.c, ja.peerId],
      [a.c, 'z'.repeat(32)],
      [a.c, 'short'],
    ] as const) {
      const r = await c.get(`${BASE}/peers/${id}/events`);
      expect(r.status).toBe(404);
      expect((await post(c, id, 'signal', { messages: [{ to: ja.peerId, signal: offer }] })).status).toBe(404);
      expect((await post(c, id, 'state', { audio: true, video: true, screen: true })).status).toBe(404);
      expect((await post(c, id, 'heartbeat')).status).toBe(404);
      expect((await post(c, id, 'leave')).status).toBe(404);
      expect((await post(c, id, 'end')).status).toBe(404);
    }
    expect((await new Client(t.app).get(`${BASE}/peers/${ja.peerId}/events`)).status).toBe(401);
  });
});

describe('what the server refuses to pass on', () => {
  it('malformed or oversized messages: a 400 and nothing delivered', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const jb = await join(b.c, code);
    const sa = await listen(a.c, ja.peerId);
    const to = ja.peerId;
    const bad: unknown[] = [
      {},
      { messages: [] },
      { messages: [{ to, signal: { kind: 'description', type: 'rollback', sdp: 'v=0' } }] },
      { messages: [{ to, signal: { kind: 'description', type: 'offer', sdp: '' } }] },
      { messages: [{ to, signal: { kind: 'description', type: 'offer', sdp: 'x'.repeat(MEET_LIMITS.sdpMax + 1) } }] },
      { messages: [{ to, signal: { kind: 'candidate', candidate: 'x'.repeat(MEET_LIMITS.candidateMax + 1) } }] },
      { messages: [{ to, signal: { kind: 'script', src: 'x' } }] },
      { messages: [{ to, signal: offer, from: ja.peerId }] },
      { messages: [{ to: 'not-an-id', signal: offer }] },
      { messages: Array.from({ length: MEET_LIMITS.maxSignalBatch + 1 }, () => ({ to, signal: candidate })) },
      { messages: [{ to, signal: offer }], extra: true },
    ];
    for (const body of bad)
      expect((await post(b.c, jb.peerId, 'signal', body as object)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect((await post(b.c, jb.peerId, 'state', { audio: 'yes' })).status).toBe(400);
    expect((await post(b.c, jb.peerId, 'state', { audio: true, video: true, screen: true, x: 1 })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 50));
    expect(sa.closeFrom('signal')).toHaveLength(0);
    sa.stop();
  });

  it('a message for somebody in ANOTHER meeting is dropped without a word', async () => {
    const a = await staffClient(t, 'support');
    const x = await staffClient(t, 'support');
    const mine = await join(a.c, (await start(a.c)).code);
    const theirs = await join(x.c, (await start(x.c)).code);
    const sx = await listen(x.c, theirs.peerId);
    const r = await post(a.c, mine.peerId, 'signal', { messages: [{ to: theirs.peerId, signal: offer }] });
    expect(r.status).toBe(200);
    await new Promise((res) => setTimeout(res, 50));
    expect(sx.frames).toHaveLength(0);
    sx.stop();
  });
});

describe('leaving and ending', () => {
  it('leaving tells the others; only whoever started it can end it for everybody', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const jb = await join(b.c, code);
    const sa = await listen(a.c, ja.peerId);
    const sb = await listen(b.c, jb.peerId);
    const denied = await post(b.c, jb.peerId, 'end');
    expect(denied.status).toBe(403);
    expect((await post(b.c, jb.peerId, 'heartbeat')).status).toBe(200);
    expect((await post(a.c, ja.peerId, 'heartbeat')).status).toBe(200);
    await post(b.c, jb.peerId, 'leave');
    await sa.waitFor(() => sa.closeFrom('peer_left').length === 1);
    expect(sa.closeFrom('peer_left')[0]!.data.peerId).toBe(jb.peerId);
    await sb.waitFor(() => sb.ended());
    expect((await post(b.c, jb.peerId, 'state', { audio: true, video: true, screen: true })).status).toBe(404); // the place is gone

    expect((await post(a.c, ja.peerId, 'end')).status).toBe(200);
    await sa.waitFor(() => sa.closeFrom('closed').length === 1);
    expect(sa.closeFrom('closed')[0]!.data).toEqual({ reason: 'ended' });
    await sa.waitFor(() => sa.ended());
    expect((await a.c.post(`${BASE}/join`, { code })).status).toBe(404);
  });

  it('a session that ends takes the person out of the call, and their stream closes', async () => {
    const a = await staffClient(t, 'support');
    const b = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const jb = await join(b.c, code);
    const sa = await listen(a.c, ja.peerId);
    const sb = await listen(b.c, jb.peerId);
    await t.db.run('UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ?', new Date().toISOString(), b.staff.id);
    const sessions = new StaffSessionService(t.db);
    expect(await t.app.meet.enforceSessions((id) => sessions.isLive(id), Date.now())).toBe(1);
    await sb.waitFor(() => sb.closeFrom('closed').length === 1);
    expect(sb.closeFrom('closed')[0]!.data).toEqual({ reason: 'session_ended' });
    await sa.waitFor(() => sa.closeFrom('peer_left').length === 1);
    expect(sa.closeFrom('peer_left')[0]!.data.peerId).toBe(jb.peerId);
    sa.stop();
  });

  it('a member who is disabled is out of the call as well', async () => {
    const a = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    const sa = await listen(a.c, ja.peerId);
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), a.staff.id);
    const sessions = new StaffSessionService(t.db);
    await t.app.meet.enforceSessions((id) => sessions.isLive(id), Date.now());
    await sa.waitFor(() => sa.closeFrom('closed').length === 1);
    expect(t.app.meet.peer(ja.peerId)).toBeNull();
  });

  it('the clock of the server cleans up: a place whose stream never opened is removed', async () => {
    const a = await staffClient(t, 'support');
    const { code } = await start(a.c);
    const ja = await join(a.c, code);
    expect(t.app.meet.peer(ja.peerId)).not.toBeNull();
    t.app.meet.sweep(Date.now() + (MEET_LIMITS.unattachedGraceSeconds + 5) * 1000);
    expect(t.app.meet.peer(ja.peerId)).toBeNull();
    expect((await a.c.get(`${BASE}/peers/${ja.peerId}/events`)).status).toBe(404);
  });
});

describe('limits', () => {
  it('one member cannot hold more than the allowed number of meetings open', async () => {
    const a = await staffClient(t, 'support');
    for (let i = 0; i < MEET_LIMITS.maxRoomsPerMember; i++) await start(a.c);
    const r = await a.c.post(`${BASE}/rooms`, {});
    expect(r.status).toBe(409);
  });
});

describe('the staff stays signed in while on a call and is not kept signed in by it', () => {
  it("the heartbeat counts as activity: it refreshes the session's last-seen time", async () => {
    const s: { staff: TestStaff; c: Client } = await staffClient(t, 'support');
    const { code } = await start(s.c);
    const j = await join(s.c, code);
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    await t.db.run('UPDATE staff_sessions SET last_seen_at = ? WHERE staff_id = ?', old, s.staff.id);
    expect((await post(s.c, j.peerId, 'heartbeat')).status).toBe(200);
    const row = await t.db.one<{ last_seen_at: string }>('SELECT last_seen_at FROM staff_sessions WHERE staff_id = ?', s.staff.id);
    expect(Date.parse(row!.last_seen_at)).toBeGreaterThan(Date.parse(old));
  });

  it('an idle session is not "live" for a call, and checking it never refreshes it', async () => {
    const s = await staffClient(t, 'support');
    const row = await t.db.one<{ id: string }>('SELECT id FROM staff_sessions WHERE staff_id = ?', s.staff.id);
    const sessions = new StaffSessionService(t.db);
    expect(await sessions.isLive(row!.id)).toBe(true);
    const old = new Date(Date.now() - 20 * 60_000).toISOString();
    await t.db.run('UPDATE staff_sessions SET last_seen_at = ? WHERE id = ?', old, row!.id);
    expect(await sessions.isLive(row!.id)).toBe(false);
    const after = await t.db.one<{ last_seen_at: string; revoked_at: string | null }>('SELECT * FROM staff_sessions WHERE id = ?', row!.id);
    expect(after!.last_seen_at).toBe(old);
    expect(await sessions.isLive('missing')).toBe(false);
  });
});

describe('stopping the server', () => {
  it('closes without waiting for calls that are open, and tells the people in them', async () => {
    const own = await makeApp();
    const inject = async (c: Client, peerId: string) =>
      own.app.inject({ method: 'GET', url: `${BASE}/peers/${peerId}/events`, headers: { cookie: c.cookie! }, payloadAsStream: true });
    const a = await staffClient(own, 'support');
    const room = (await a.c.post(`${BASE}/rooms`, {})).body;
    const joined = MeetJoinedSchema.parse((await a.c.post(`${BASE}/join`, { code: room.code })).body);
    const res = await inject(a.c, joined.peerId);
    let text = '';
    res.stream().on('data', (d: Buffer) => (text += d.toString('utf8')));
    const started = Date.now();
    await own.app.close(); // would hang here if the open stream were not ended first
    expect(Date.now() - started).toBeLessThan(5000);
    expect(text).toContain('event: closed');
    expect(text).toContain('server_stopping');
  });
});
