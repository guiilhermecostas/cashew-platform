import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEET_LIMITS, MeetJoinedSchema } from '@cashew/shared';
import { Client, makeApp, mailsTo, ORIGIN, signedUp, verifyEmail, type TestCtx } from './helpers.js';
import { staffClient } from './admin-helpers.js';
import { openEvents } from './support/meet-stream.js';

/**
 * ADR-0039 over HTTP: platform users invited to a meeting (they see nothing of the console), what a full-access member can lock, the chat, the invitations and
 * who may end a meeting. Guests come in by the platform's own door (`/api/meet`, their own cookie and CSRF token); the console's door is `/api/admin/meet`.
 */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});
const STAFF = '/api/admin/meet';
const GUEST = '/api/meet';
const listen = (base: string, c: Client, peerId: string) => openEvents(t.app, base, c, peerId);
const post = (c: Client, base: string, peerId: string, what: string, body: object = {}) => c.post(`${base}/peers/${peerId}/${what}`, body);

/** A platform user who can sign in (e-mail verified). */
const user = async (over: Record<string, unknown> = {}) => {
  const u = await signedUp(t, over);
  await verifyEmail(t, u.email);
  return { ...u, userId: u.session.user.id as string, accountId: u.session.account.id as string };
};
/** A full-access member and a plain one. */
const admin = () => staffClient(t, 'admin');
const plain = () => staffClient(t, 'support');
const start = async (c: Client, body: object = {}) => (await c.post(`${STAFF}/rooms`, body)).body.code as string;
const joinAs = async (base: string, c: Client, code: string) => {
  const r = await c.post(`${base}/join`, { code });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return MeetJoinedSchema.parse(r.body);
};

describe('the two doors', () => {
  it("a guest cannot use the console's door and a member cannot use the platform's; neither can start a meeting through the guest door", async () => {
    const g = await user();
    const a = await admin();
    expect((await g.c.get(`${STAFF}/rooms`)).status).toBe(401);
    expect((await g.c.post(`${STAFF}/rooms`, {})).status).toBe(401);
    expect((await a.c.get(`${GUEST}/invitations`)).status).toBe(401);
    expect((await a.c.post(`${GUEST}/join`, { code: 'aaaa-aaaa-aaaa-aaaa' })).status).toBe(401);
    expect((await g.c.post(`${GUEST}/rooms`, {})).status).toBe(404); // there is no such route for a guest
    expect((await new Client(t.app).get(`${GUEST}/invitations`)).status).toBe(401);
  });

  it('a guest whose e-mail is not verified cannot use it', async () => {
    const u = await signedUp(t);
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE id = ?', u.session.user.id);
    const r = await u.c.get(`${GUEST}/invitations`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('email_not_verified');
  });

  it("a state-changing guest call needs the platform's CSRF token and its own origin", async () => {
    const g = await user();
    const bare = await t.app.inject({
      method: 'POST',
      url: `${GUEST}/join`,
      headers: { cookie: g.c.cookie!, origin: ORIGIN },
      payload: { code: 'aaaa-aaaa-aaaa-aaaa' },
    });
    expect(bare.statusCode).toBe(403);
    expect(JSON.parse(bare.body).error.code).toBe('csrf_invalid');
    const foreign = await t.app.inject({
      method: 'POST',
      url: `${GUEST}/join`,
      headers: { cookie: g.c.cookie!, origin: 'https://evil.example', 'x-csrf-token': g.c.csrf! },
      payload: { code: 'aaaa-aaaa-aaaa-aaaa' },
    });
    expect(foreign.statusCode).toBe(403);
  });
});

describe('inviting', () => {
  it('a guest cannot join until they are invited, and then can: the uninvited get the same 404 as for a wrong code', async () => {
    const a = await admin();
    const g = await user();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    expect((await g.c.post(`${GUEST}/join`, { code })).status).toBe(404);
    expect((await g.c.post(`${GUEST}/join`, { code: 'aaaa-aaaa-aaaa-aaaa' })).status).toBe(404);
    const inv = await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    expect(inv.body).toEqual({ all: false, invited: 1, emailed: 1 });
    const joined = await joinAs(GUEST, g.c, code);
    expect(joined.self).toEqual({ kind: 'guest', moderator: false, canUpload: false });
    expect(joined.host).toBe(false);
    expect(joined.peers.map((p) => [p.kind, p.moderator])).toEqual([['staff', true]]);
  });

  it('naming people e-mails each one (Portuguese and English, the link with the code after #), and nobody else', async () => {
    const a = await admin();
    const named = await user({ firstName: 'Nina', lastName: 'Invited' });
    const other = await user({ firstName: 'Otto', lastName: 'Left-out' });
    const code = await start(a.c, { title: 'Roadmap' });
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [named.userId] });
    const mails = await mailsTo(t, named.email);
    const mail = mails.find((m) => /reunião/.test(m.subject))!;
    expect(mail).toBeTruthy();
    expect(mail.body).toContain(`${ORIGIN}/meet#${code}`);
    expect(mail.body).toContain('Roadmap');
    expect(mail.body).toContain('Join the meeting');
    expect(mail.body).toContain('mais nada'); // "it opens nothing else"
    expect((await mailsTo(t, other.email)).some((m) => /reunião/.test(m.subject))).toBe(false);
    // a second invitation to the same person is not a second e-mail
    const again = await post(a.c, STAFF, host.peerId, 'invite', { userIds: [named.userId] });
    expect(again.body).toEqual({ all: false, invited: 0, emailed: 0 });
    expect((await mailsTo(t, named.email)).filter((m) => /reunião/.test(m.subject))).toHaveLength(1);
  });

  it('a person who cannot sign in (e-mail not verified) is never mailed or listed', async () => {
    const a = await admin();
    const gone = await user({ firstName: 'Rita', lastName: 'Removed' });
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE id = ?', gone.userId);
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    const inv = await post(a.c, STAFF, host.peerId, 'invite', { userIds: [gone.userId] });
    expect(inv.body.emailed).toBe(0);
    const found = await a.c.get(`${STAFF}/invitees?q=Removed`);
    expect(found.body.data).toEqual([]);
  });

  it('"everybody" opens the meeting to any signed-in user and puts a notice in every dashboard', async () => {
    const a = await admin();
    const g1 = await user();
    const g2 = await user();
    const code = await start(a.c, { title: 'All hands' });
    const host = await joinAs(STAFF, a.c, code);
    expect((await g1.c.post(`${GUEST}/join`, { code })).status).toBe(404);
    const inv = await post(a.c, STAFF, host.peerId, 'invite', { all: true });
    expect(inv.body).toMatchObject({ all: true, invited: 0 });
    await joinAs(GUEST, g1.c, code);
    await joinAs(GUEST, g2.c, code);
    const accounts = await t.db.one<{ c: number }>('SELECT count(*)::int AS c FROM accounts');
    const note = await t.db.one<{ id: string; link: string; recipients: number; expires_at: string; created_by: string | null }>(
      "SELECT id, link, recipients, expires_at, created_by FROM notifications WHERE link = ? AND status = 'sent'",
      `/meet#${code}`,
    );
    expect(note!.recipients).toBe(accounts!.c);
    expect(note!.created_by).toBeNull();
    expect(Date.parse(note!.expires_at)).toBeGreaterThan(Date.now());
    const inbox = await g1.c.get('/api/notifications');
    expect(JSON.stringify(inbox.body)).toContain(`/meet#${code}`);
  });

  it('lists to a user the meetings they were invited to, and nothing about the others', async () => {
    const a = await admin();
    const g = await user();
    const mine = await start(a.c, { title: 'For you' });
    const theirs = await start(a.c, { title: 'Not for you' });
    const host = await joinAs(STAFF, a.c, mine);
    await joinAs(STAFF, a.c, theirs);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    const r = await g.c.get(`${GUEST}/invitations`);
    expect(r.status).toBe(200);
    const titles = r.body.data.map((x: { title: string }) => x.title);
    expect(titles).toContain('For you');
    expect(titles).not.toContain('Not for you');
    expect(JSON.stringify(r.body)).not.toContain(theirs);
  });

  it('only full access invites, searches for people or locks; a plain member is refused before anything happens', async () => {
    const a = await admin();
    const p = await plain();
    const g = await user();
    const code = await start(p.c);
    const host = await joinAs(STAFF, p.c, code);
    expect((await post(p.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] })).status).toBe(403);
    expect((await post(p.c, STAFF, host.peerId, 'lock', { target: 'all', caps: ['audio'], locked: true })).status).toBe(403);
    expect((await p.c.get(`${STAFF}/invitees?q=Ada`)).status).toBe(403);
    expect((await g.c.post(`${GUEST}/join`, { code })).status).toBe(404);
    expect((await a.c.get(`${STAFF}/invitees?q=Ada`)).status).toBe(200);
  });

  it('searching: by name or address, short text is refused, wildcards are text, and the answer is capped', async () => {
    const a = await admin();
    const u = await user({ firstName: 'Zelda', lastName: 'Findable' });
    const byName = await a.c.get(`${STAFF}/invitees?q=zelda%20find`);
    expect(byName.body.data).toEqual([{ userId: u.userId, name: 'Zelda Findable', email: u.email }]);
    expect((await a.c.get(`${STAFF}/invitees?q=${encodeURIComponent(u.email.slice(0, 8))}`)).body.data.length).toBeGreaterThan(0);
    expect((await a.c.get(`${STAFF}/invitees?q=z`)).status).toBe(400);
    expect((await a.c.get(`${STAFF}/invitees`)).status).toBe(400);
    expect((await a.c.get(`${STAFF}/invitees?q=%25%25`)).body.data).toEqual([]); // "%%" is not "anything"
    expect(
      (await a.c.get(`${STAFF}/invitees?q=a_a`)).body.data.every((x: { name: string; email: string }) => /a.a/i.test(x.name + x.email)),
    ).toBe(true);
    for (let i = 0; i < 3; i++) await user({ firstName: 'Many', lastName: `Person${i}` });
    expect((await a.c.get(`${STAFF}/invitees?q=Many`)).body.data.length).toBeLessThanOrEqual(20);
  });

  it('bad invitations: nothing named, junk ids, too many, both kinds at once', async () => {
    const a = await admin();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    for (const body of [
      {},
      { userIds: [] },
      { userIds: ['not-a-user'] },
      { userIds: Array.from({ length: MEET_LIMITS.maxInvitesPerRequest + 1 }, (_, i) => `usr_${String(i).padStart(12, 'a')}`) },
      { all: true, userIds: ['usr_aaaaaaaaaaaa'] },
      { all: false },
    ])
      expect((await post(a.c, STAFF, host.peerId, 'invite', body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
  });

  it('is audited (who, which meeting, how many) and never with the code', async () => {
    const a = await admin();
    const g = await user();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    await post(a.c, STAFF, host.peerId, 'lock', { target: 'all', caps: ['audio', 'chat'], locked: true });
    await joinAs(GUEST, g.c, code).catch(() => undefined);
    const rows = await t.db.all<{ type: string; meta: string | null }>(
      "SELECT type, meta FROM audit_log WHERE type IN ('admin.meet.invited','admin.meet.locked','meet.guest_joined') AND meta LIKE ? ORDER BY id",
      `%${a.staff.id}%`,
    );
    expect(rows.map((r) => r.type)).toEqual(['admin.meet.invited', 'admin.meet.locked']);
    expect(JSON.parse(rows[0]!.meta!)).toMatchObject({ staffId: a.staff.id, all: false, invited: 1 });
    expect(JSON.parse(rows[1]!.meta!)).toMatchObject({ target: 'all', caps: ['audio', 'chat'], locked: true });
    const guestRow = await t.db.one<{ meta: string | null; user_id: string | null }>(
      "SELECT meta, user_id FROM audit_log WHERE type = 'meet.guest_joined' ORDER BY id DESC LIMIT 1",
    );
    expect(guestRow?.user_id).toBe(g.userId);
    for (const r of [...rows, guestRow!]) expect(r.meta ?? '').not.toContain(code);
  });
});

describe('locks over HTTP', () => {
  const room = async () => {
    const a = await admin();
    const g = await user({ firstName: 'Gabi', lastName: 'Guest' });
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    const guest = await joinAs(GUEST, g.c, code);
    const sa = await listen(STAFF, a.c, host.peerId);
    const sg = await listen(GUEST, g.c, guest.peerId);
    return { a, g, code, host, guest, sa, sg };
  };

  it("a lock reaches everybody at once; a locked guest's state is shown as off and the lock cannot be undone by them", async () => {
    const r = await room();
    expect(
      (await post(r.a.c, STAFF, r.host.peerId, 'lock', { target: r.guest.peerId, caps: ['audio', 'video', 'screen'], locked: true }))
        .status,
    ).toBe(200);
    await r.sg.waitFor(() => r.sg.closeFrom('locks').length === 1);
    expect(r.sg.closeFrom('locks')[0]!.data.locks).toEqual({ all: [], peers: { [r.guest.peerId]: ['audio', 'video', 'screen'] } });
    await r.sa.waitFor(() => r.sa.closeFrom('locks').length === 1);
    expect(await post(r.g.c, GUEST, r.guest.peerId, 'state', { audio: true, video: true, screen: true })).toMatchObject({ status: 200 });
    await new Promise((res) => setTimeout(res, 50));
    const states = r.sa.closeFrom('peer_state').filter((f) => f.data.peerId === r.guest.peerId);
    expect(states.every((f) => !f.data.state.audio && !f.data.state.video && !f.data.state.screen)).toBe(true);
    // the guest has no way to unlock: the lock route is not theirs
    expect((await post(r.g.c, GUEST, r.guest.peerId, 'lock', { target: r.guest.peerId, caps: ['audio'], locked: false })).status).toBe(404);
    expect((await post(r.g.c, STAFF, r.guest.peerId, 'lock', { target: r.guest.peerId, caps: ['audio'], locked: false })).status).toBe(401);
    expect(
      (await post(r.a.c, STAFF, r.host.peerId, 'lock', { target: r.guest.peerId, caps: ['audio', 'video', 'screen'], locked: false }))
        .status,
    ).toBe(200);
    expect((await post(r.g.c, GUEST, r.guest.peerId, 'state', { audio: true, video: false, screen: false })).status).toBe(200);
    await r.sa.waitFor(() => r.sa.closeFrom('peer_state').some((f) => f.data.peerId === r.guest.peerId && f.data.state.audio === true));
    r.sa.stop();
    r.sg.stop();
  });

  it('bad lock requests: unknown capability, nothing chosen, a made-up person, extra keys', async () => {
    const r = await room();
    for (const body of [
      {},
      { target: 'all', caps: [], locked: true },
      { target: 'all', caps: ['nuke'], locked: true },
      { target: 'nope', caps: ['audio'], locked: true },
      { target: 'all', caps: ['audio'], locked: true, x: 1 },
      { target: 'all', caps: ['audio'] },
    ])
      expect((await post(r.a.c, STAFF, r.host.peerId, 'lock', body)).status, JSON.stringify(body)).toBe(400);
    expect((await post(r.a.c, STAFF, r.host.peerId, 'lock', { target: 'f'.repeat(32), caps: ['audio'], locked: true })).status).toBe(404);
    expect((await post(r.a.c, STAFF, r.host.peerId, 'lock', { target: r.host.peerId, caps: ['audio'], locked: true })).status).toBe(400); // an administrator cannot be locked
    r.sa.stop();
    r.sg.stop();
  });
});

describe('chat over HTTP', () => {
  it('a guest and a member talk, each stamped with their own name; the history comes with joining; a lock on the chat is enforced by the server', async () => {
    const a = await admin();
    const g = await user({ firstName: 'Chat', lastName: 'Guest' });
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    const sa = await listen(STAFF, a.c, host.peerId);
    expect((await post(a.c, STAFF, host.peerId, 'chat', { text: 'Welcome everyone' })).status).toBe(200);
    const guest = await joinAs(GUEST, g.c, code);
    expect(guest.chat.map((m) => [m.name, m.text])).toEqual([[expect.any(String), 'Welcome everyone']]); // a newcomer sees what was said
    const sg = await listen(GUEST, g.c, guest.peerId);
    expect((await post(g.c, GUEST, guest.peerId, 'chat', { text: '  hello  ' })).status).toBe(200);
    await sa.waitFor(() => sa.closeFrom('chat').length === 2);
    expect(sa.closeFrom('chat')[1]!.data.message).toMatchObject({ name: 'Chat Guest', text: 'hello', from: guest.peerId });
    await sg.waitFor(() => sg.closeFrom('chat').length >= 1);
    // locked: the server refuses
    await post(a.c, STAFF, host.peerId, 'lock', { target: guest.peerId, caps: ['chat'], locked: true });
    const refused = await post(g.c, GUEST, guest.peerId, 'chat', { text: 'still here?' });
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toContain('locked');
    expect((await post(a.c, STAFF, host.peerId, 'chat', { text: 'administrators are never locked' })).status).toBe(200);
    sa.stop();
    sg.stop();
  });

  it('bad messages: empty, too long, control characters, extra keys; and a burst is slowed down', async () => {
    const a = await admin();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    for (const body of [
      {},
      { text: '' },
      { text: '   ' },
      { text: 'x'.repeat(MEET_LIMITS.chatMax + 1) },
      { text: 'a\nb' },
      { text: 'a\u0000b' },
      { text: 'ok', extra: 1 },
    ])
      expect((await post(a.c, STAFF, host.peerId, 'chat', body)).status, JSON.stringify(body).slice(0, 40)).toBe(400);
    expect((await post(a.c, STAFF, host.peerId, 'chat', { text: '<img src=x onerror=alert(1)>' })).status).toBe(200); // text, never markup: the page shows it as text
    for (let i = 0; i < MEET_LIMITS.chatBurst; i++) await post(a.c, STAFF, host.peerId, 'chat', { text: `m${i}` });
    const slow = await post(a.c, STAFF, host.peerId, 'chat', { text: 'one too many' });
    expect(slow.status).toBe(429);
    expect(slow.headers['retry-after']).toBeTruthy();
  });

  it("is nobody else's: another meeting's place and a made-up place are the same 404", async () => {
    const a = await admin();
    const b = await admin();
    const codeA = await start(a.c);
    const hostA = await joinAs(STAFF, a.c, codeA);
    const hostB = await joinAs(STAFF, b.c, await start(b.c));
    expect((await post(b.c, STAFF, hostA.peerId, 'chat', { text: 'intruder' })).status).toBe(404);
    expect((await post(a.c, STAFF, 'z'.repeat(32), 'chat', { text: 'x' })).status).toBe(404);
    void hostB;
  });
});

describe('ending, and the session of a guest', () => {
  it('an administrator who did not start the meeting can end it for everybody, guests included; a plain member who did not start it cannot', async () => {
    const starter = await plain();
    const other = await admin();
    const bystander = await plain();
    const g = await user();
    const code = await start(starter.c);
    const s = await joinAs(STAFF, starter.c, code);
    const adm = await joinAs(STAFF, other.c, code);
    const by = await joinAs(STAFF, bystander.c, code);
    await post(other.c, STAFF, adm.peerId, 'invite', { userIds: [g.userId] });
    const guest = await joinAs(GUEST, g.c, code);
    const sg = await listen(GUEST, g.c, guest.peerId);
    expect((await post(bystander.c, STAFF, by.peerId, 'end')).status).toBe(403);
    expect((await post(other.c, STAFF, adm.peerId, 'end')).status).toBe(200);
    await sg.waitFor(() => sg.closeFrom('closed').length === 1);
    expect(sg.closeFrom('closed')[0]!.data).toEqual({ reason: 'ended' });
    expect((await g.c.post(`${GUEST}/join`, { code })).status).toBe(404);
    void s;
  });

  it('a guest whose session ends (revoked, or idle) is taken out of the call', async () => {
    const a = await admin();
    const g = await user();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    const guest = await joinAs(GUEST, g.c, code);
    const sg = await listen(GUEST, g.c, guest.peerId);
    const sa = await listen(STAFF, a.c, host.peerId);
    const live = (realm: 'staff' | 'merchant', id: string) => (realm === 'merchant' ? t.app.sessions.isLive(id) : Promise.resolve(true));
    expect(await t.app.meet.enforceSessions(live, Date.now())).toBe(0); // everybody is fine
    await t.db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ?', new Date().toISOString(), g.userId);
    expect(await t.app.meet.enforceSessions(live, Date.now())).toBe(1);
    await sg.waitFor(() => sg.closeFrom('closed').length === 1);
    expect(sg.closeFrom('closed')[0]!.data).toEqual({ reason: 'session_ended' });
    await sa.waitFor(() => sa.closeFrom('peer_left').length === 1);
    sa.stop();
  });

  it('the guest\'s heartbeat counts as activity for their own session (an idle platform session is not "live")', async () => {
    const a = await admin();
    const g = await user();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    const guest = await joinAs(GUEST, g.c, code);
    const old = new Date(Date.now() - 20 * 60_000).toISOString();
    await t.db.run('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?', old, g.userId);
    expect((await post(g.c, GUEST, guest.peerId, 'heartbeat')).status).toBe(200);
    const row = await t.db.one<{ id: string; last_seen_at: string }>('SELECT id, last_seen_at FROM sessions WHERE user_id = ?', g.userId);
    expect(Date.parse(row!.last_seen_at)).toBeGreaterThan(Date.parse(old));
    expect(await t.app.sessions.isLive(row!.id)).toBe(true);
    await t.db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', new Date(Date.now() - 45 * 60_000).toISOString(), row!.id);
    expect(await t.app.sessions.isLive(row!.id)).toBe(false);
    expect(await t.app.sessions.isLive('missing')).toBe(false);
  });

  it('a call is not cut short by the general write ceiling of the platform (many requests in a row all pass)', async () => {
    const a = await admin();
    const g = await user();
    const code = await start(a.c);
    const host = await joinAs(STAFF, a.c, code);
    await post(a.c, STAFF, host.peerId, 'invite', { userIds: [g.userId] });
    const guest = await joinAs(GUEST, g.c, code);
    const statuses = new Set<number>();
    for (let i = 0; i < 30; i++) statuses.add((await post(g.c, GUEST, guest.peerId, 'heartbeat')).status);
    expect([...statuses]).toEqual([200]);
  });
});
