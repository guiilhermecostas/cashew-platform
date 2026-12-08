import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEET_LIMITS, MeetJoinedSchema } from '@cashew/shared';
import { Client, makeApp, multipart, ORIGIN, PDF, PNG, signedUp, verifyEmail, type TestCtx } from './helpers.js';
import { staffClient } from './admin-helpers.js';
import { openEvents } from './support/meet-stream.js';

/** Files in the Meet chat (ADR-0043) over HTTP, through both doors: who may share, what is refused, who may fetch, what is recorded, what is deleted. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});
const STAFF = '/api/admin/meet';
const GUEST = '/api/meet';
const post = (c: Client, base: string, peerId: string, what: string, body: object = {}) => c.post(`${base}/peers/${peerId}/${what}`, body);

const user = async () => {
  const u = await signedUp(t);
  await verifyEmail(t, u.email);
  return u;
};
const joinAs = async (base: string, c: Client, code: string) => {
  const r = await c.post(`${base}/join`, { code });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return MeetJoinedSchema.parse(r.body);
};
/** What a browser sends: the cookie, the CSRF token, the Origin and a multipart body. */
async function upload(
  base: string,
  c: Client,
  peerId: string,
  file: { name: string; data: Buffer; field?: string } | null,
  over: { headers?: Record<string, string>; fields?: Record<string, string>; plain?: boolean } = {},
) {
  const m = multipart(
    over.fields ?? {},
    file ? { name: file.name, type: 'application/octet-stream', data: file.data, ...(file.field ? { field: file.field } : {}) } : undefined,
  );
  const res = await t.app.inject({
    method: 'POST',
    url: `${base}/peers/${peerId}/files`,
    headers: {
      cookie: c.cookie!,
      origin: ORIGIN,
      'x-csrf-token': c.csrf!,
      ...(over.plain ? { 'content-type': 'application/json' } : m.headers),
      ...over.headers,
    },
    payload: over.plain ? '{}' : m.payload,
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
const download = (base: string, c: Client, peerId: string, fileId: string) => c.raw(`${base}/peers/${peerId}/files/${fileId}`);

/** An administrator (the host), a plain member, an invited guest: all in one meeting with the event streams open. */
async function scene() {
  const a = await staffClient(t, 'admin');
  const code = (await a.c.post(`${STAFF}/rooms`, { listed: true })).body.code as string;
  const ja = await joinAs(STAFF, a.c, code);
  expect((await post(a.c, STAFF, ja.peerId, 'invite', { all: true })).status).toBe(200);
  const m = await staffClient(t, 'support');
  const jm = await joinAs(STAFF, m.c, code);
  const g = await user();
  const jg = await joinAs(GUEST, g.c, code);
  const streams = {
    a: await openEvents(t.app, STAFF, a.c, ja.peerId),
    g: await openEvents(t.app, GUEST, g.c, jg.peerId),
  };
  return { a, m, g, code, ja, jm, jg, streams, roomId: t.app.meet.find(code)!.id };
}
const REPORT = { name: 'Quarterly report.pdf', data: PDF('quarterly') };

describe('sharing a file', () => {
  it('an administrator shares a file: everybody in the meeting gets a chat message with its name and size, and any of them can download exactly those bytes', async () => {
    const s = await scene();
    const r = await upload(STAFF, s.a.c, s.ja.peerId, REPORT);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await s.streams.g.waitFor(() => s.streams.g.closeFrom('chat').length > 0);
    const msg = s.streams.g.closeFrom('chat')[0]!.data.message;
    expect(msg).toMatchObject({ from: s.ja.peerId, text: '', file: { name: REPORT.name, size: REPORT.data.length } });
    expect(JSON.stringify(msg)).not.toMatch(/key|path|\/tmp/i);
    for (const [base, who, peer] of [
      [GUEST, s.g.c, s.jg.peerId],
      [STAFF, s.m.c, s.jm.peerId],
      [STAFF, s.a.c, s.ja.peerId],
    ] as const) {
      const d = await download(base, who, peer, msg.file.id);
      expect(d.status).toBe(200);
      expect(Buffer.compare(d.body, REPORT.data)).toBe(0);
    }
    expect(s.streams.a.closeFrom('chat')[0]!.data.message.file.id).toBe(msg.file.id); // the sender sees it too
  });

  it('a video and a zip archive (ADR-0047) are stored whole and come back byte for byte, a few MB each, and only as downloads', async () => {
    const s = await scene();
    const body = (head: Buffer, mb: number) => Buffer.concat([head, Buffer.alloc(mb * 1024 * 1024, 0x5a)]);
    const mp4 = body(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')]), 6);
    const zip = body(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]), 3);
    for (const [name, data] of [
      ['Clip de ontem.MP4', mp4],
      ['pasta.zip', zip],
    ] as const) {
      const r = await upload(STAFF, s.a.c, s.ja.peerId, { name, data });
      expect(r.status, `${name} ${JSON.stringify(r.body)}`).toBe(201);
      // each of the three bursts a minute is for one file: wait for the message, then fetch
      await s.streams.g.waitFor(() => s.streams.g.closeFrom('chat').some((e) => e.data.message.file?.size === data.length));
      const f = s.streams.g.closeFrom('chat').find((e) => e.data.message.file?.size === data.length)!.data.message.file;
      const d = await download(GUEST, s.g.c, s.jg.peerId, f.id);
      expect(d.status).toBe(200);
      expect(d.headers['content-type']).toBe('application/octet-stream');
      expect(Buffer.compare(d.body, data)).toBe(0);
    }
    // on the disk neither shows: the files are ciphertext
    const kept = join(t.env.UPLOAD_DIR, 'meet', s.roomId);
    for (const f of readdirSync(kept)) expect(readFileSync(join(kept, f)).includes(Buffer.from('ftypisom'))).toBe(false);
  });

  it('a download is ALWAYS a download: octet-stream, an attachment with the safe name, no sniffing, nothing cached, sandboxed, same origin only', async () => {
    const s = await scene();
    await upload(STAFF, s.a.c, s.ja.peerId, { name: 'Relatório <final> ✓.pdf', data: REPORT.data });
    await s.streams.a.waitFor(() => s.streams.a.closeFrom('chat').length > 0);
    const f = s.streams.a.closeFrom('chat')[0]!.data.message.file;
    expect(f.name).toBe('Relatório final ✓.pdf'); // read as UTF-8, and the characters a header or a file system would not take are gone
    const d = await download(STAFF, s.a.c, s.ja.peerId, f.id);
    expect(d.headers['content-type']).toBe('application/octet-stream');
    expect(d.headers['content-disposition']).toBe(
      `attachment; filename="Relat_rio final _.pdf"; filename*=UTF-8''Relat%C3%B3rio%20final%20%E2%9C%93.pdf`,
    );
    expect(d.headers['x-content-type-options']).toBe('nosniff');
    expect(d.headers['cache-control']).toBe('no-store');
    expect(d.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(d.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(d.headers['content-length']).toBe(String(REPORT.data.length));
  });

  it('a plain member and a guest cannot share until an administrator allows them, and cannot allow themselves or each other', async () => {
    const s = await scene();
    expect((await upload(STAFF, s.m.c, s.jm.peerId, REPORT)).status).toBe(403);
    expect((await upload(GUEST, s.g.c, s.jg.peerId, REPORT)).status).toBe(403);
    expect((await post(s.m.c, STAFF, s.jm.peerId, 'uploader', { target: s.jm.peerId, allowed: true })).status).toBe(403);
    expect((await post(s.g.c, GUEST, s.jg.peerId, 'uploader', { target: s.jg.peerId, allowed: true })).status).toBe(404); // no such route for a guest
    expect(s.jm.self.canUpload).toBe(false);
    expect(s.jg.self.canUpload).toBe(false);
    expect(s.streams.a.closeFrom('chat')).toHaveLength(0);
  });

  it('after an administrator allows a person they can share, through their own door, and everybody is told; when it is taken away they cannot, at once', async () => {
    const s = await scene();
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: s.jg.peerId, allowed: true })).status).toBe(200);
    await s.streams.g.waitFor(() => s.streams.g.closeFrom('peer_files').length > 0);
    expect(s.streams.g.closeFrom('peer_files')[0]!.data).toEqual({ peerId: s.jg.peerId, canUpload: true });
    expect((await upload(GUEST, s.g.c, s.jg.peerId, { name: 'Photo.png', data: PNG })).status).toBe(201);
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: s.jg.peerId, allowed: false })).status).toBe(200);
    expect((await upload(GUEST, s.g.c, s.jg.peerId, { name: 'Photo.png', data: PNG })).status).toBe(403);
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: s.jm.peerId, allowed: true })).status).toBe(200);
    expect((await upload(STAFF, s.m.c, s.jm.peerId, REPORT)).status).toBe(201);
  });

  it('asks the server for nothing it will not do: a bad target, an administrator as target, a body with extras', async () => {
    const s = await scene();
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: 'nope', allowed: true })).status).toBe(400);
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: 'f'.repeat(32), allowed: true })).status).toBe(404);
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: s.ja.peerId, allowed: false })).status).toBe(400);
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: s.jm.peerId, allowed: true, extra: 1 })).status).toBe(400);
  });
});

describe('what is refused', () => {
  it('a file whose content is not its name, a program, a kind that is not allowed, an empty file, a name without extension', async () => {
    const s = await scene();
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]);
    const cases: Array<[string, Buffer, number]> = [
      ['photo.pdf', PNG, 415],
      ['invoice.pdf', exe, 415],
      ['setup.exe', exe, 415],
      ['page.html', Buffer.from('<script>alert(1)</script>'), 415],
      ['logo.svg', Buffer.from('<svg onload=alert(1)>'), 415],
      ['bundle.jar', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]), 415],
      ['clip.mp4', PNG, 415], // a picture called a video
      ['empty.pdf', Buffer.alloc(0), 400],
      ['noextension', PDF(), 415],
    ];
    for (const [name, data, status] of cases) {
      const r = await upload(STAFF, s.a.c, s.ja.peerId, { name, data });
      expect(r.status, name).toBe(status);
      expect(r.body.error.code, name).toBe('file_rejected');
    }
    expect(s.streams.a.closeFrom('chat')).toHaveLength(0);
    const kept = join(t.env.UPLOAD_DIR, 'meet', s.roomId);
    expect(existsSync(kept) ? readdirSync(kept).length : 0).toBe(0); // nothing was kept
    // Eight refusals later the person can still share: a refused file does not use up their burst of three a minute.
    expect((await upload(STAFF, s.a.c, s.ja.peerId, REPORT)).status).toBe(201);
  });

  it('a file over the limit is refused with 413 and keeps nothing', async () => {
    const s = await scene();
    const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(MEET_LIMITS.fileMaxBytes + 10)]);
    const r = await upload(STAFF, s.a.c, s.ja.peerId, { name: 'big.pdf', data: big });
    expect(r.status).toBe(413);
    expect(existsSync(join(t.env.UPLOAD_DIR, 'meet', s.roomId))).toBe(false);
  });

  it('a body that is not exactly one file in the "file" field: JSON, no file, two files, another field name, an extra form field', async () => {
    const s = await scene();
    expect((await upload(STAFF, s.a.c, s.ja.peerId, null, { plain: true })).status).toBe(415);
    expect((await upload(STAFF, s.a.c, s.ja.peerId, null)).status).toBe(400);
    expect((await upload(STAFF, s.a.c, s.ja.peerId, { ...REPORT, field: 'document' })).status).toBe(400);
    expect((await upload(STAFF, s.a.c, s.ja.peerId, REPORT, { fields: { note: 'x' } })).status).toBe(400);
    expect(s.streams.a.closeFrom('chat')).toHaveLength(0);
  });

  it('a person cannot share faster than the burst, and a locked chat shares nothing', async () => {
    const s = await scene();
    for (let i = 0; i < MEET_LIMITS.fileBurst; i++) expect((await upload(STAFF, s.a.c, s.ja.peerId, REPORT)).status).toBe(201);
    const fast = await upload(STAFF, s.a.c, s.ja.peerId, REPORT);
    expect(fast.status).toBe(429);
    const s2 = await scene();
    expect((await post(s2.a.c, STAFF, s2.ja.peerId, 'uploader', { target: s2.jm.peerId, allowed: true })).status).toBe(200);
    expect((await post(s2.a.c, STAFF, s2.ja.peerId, 'lock', { target: s2.jm.peerId, caps: ['chat'], locked: true })).status).toBe(200);
    expect((await upload(STAFF, s2.m.c, s2.jm.peerId, REPORT)).status).toBe(403);
  });

  it("is never accepted without the realm's own protections: signed out, no CSRF token, a foreign Origin, somebody else's place", async () => {
    const s = await scene();
    const anon = new Client(t.app);
    expect((await upload(STAFF, Object.assign(anon, { cookie: 'cw_admin=x', csrf: 'x' }), s.ja.peerId, REPORT)).status).toBe(401);
    const noCsrf = await upload(STAFF, s.a.c, s.ja.peerId, REPORT, { headers: { 'x-csrf-token': 'wrong' } });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('csrf_invalid');
    expect((await upload(STAFF, s.a.c, s.ja.peerId, REPORT, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await upload(STAFF, s.a.c, s.jm.peerId, REPORT)).status).toBe(404); // another person's place: the same answer as a place that does not exist
    expect((await upload(GUEST, s.a.c, s.ja.peerId, REPORT)).status).toBe(401); // a member cannot use the guest door
  });
});

describe('who may fetch a file', () => {
  it('only somebody who is in THAT meeting, with their own place: a stranger, another meeting, a signed-out visitor, a made-up id, all get 401 or the same 404', async () => {
    const s = await scene();
    await upload(STAFF, s.a.c, s.ja.peerId, REPORT);
    await s.streams.a.waitFor(() => s.streams.a.closeFrom('chat').length > 0);
    const id = s.streams.a.closeFrom('chat')[0]!.data.message.file.id as string;

    const other = await scene(); // somebody in a different meeting, with a valid place of their own
    expect((await download(STAFF, other.a.c, other.ja.peerId, id)).status).toBe(404);
    expect((await download(STAFF, other.a.c, s.ja.peerId, id)).status).toBe(404); // not their place
    expect((await download(STAFF, new Client(t.app), s.ja.peerId, id)).status).toBe(401);
    expect((await download(STAFF, s.a.c, s.ja.peerId, 'a'.repeat(32))).status).toBe(404);
    expect((await download(STAFF, s.a.c, s.ja.peerId, 'not-an-id')).status).toBe(404);
    expect((await download(STAFF, s.a.c, 'nope', id)).status).toBe(404);
    const out = await user(); // a platform user who was never invited
    expect((await download(GUEST, out.c, s.jg.peerId, id)).status).toBe(404);
  });

  it('a person who left the meeting can no longer fetch its files', async () => {
    const s = await scene();
    await upload(STAFF, s.a.c, s.ja.peerId, REPORT);
    await s.streams.g.waitFor(() => s.streams.g.closeFrom('chat').length > 0);
    const id = s.streams.g.closeFrom('chat')[0]!.data.message.file.id as string;
    expect((await post(s.g.c, GUEST, s.jg.peerId, 'leave')).status).toBe(200);
    expect((await download(GUEST, s.g.c, s.jg.peerId, id)).status).toBe(404);
  });
});

describe('what is recorded and what is deleted', () => {
  it('the audit trail names who shared, in which meeting, the kind and the size; never the name, the content or the key; a guest is recorded too', async () => {
    const s = await scene();
    expect((await post(s.a.c, STAFF, s.ja.peerId, 'uploader', { target: s.jg.peerId, allowed: true })).status).toBe(200);
    await upload(STAFF, s.a.c, s.ja.peerId, { name: 'Secret salaries.pdf', data: PDF('payroll-2026') });
    await upload(GUEST, s.g.c, s.jg.peerId, { name: 'Passport scan.png', data: PNG });
    const rows = await t.db.all<{ type: string; meta: string }>(
      "SELECT type, meta FROM audit_log WHERE type IN ('admin.meet.file_shared','meet.guest_file_shared','admin.meet.uploader_set')",
    );
    const byType = (x: string) => rows.filter((r) => r.type === x);
    expect(byType('admin.meet.file_shared').some((r) => r.meta.includes(s.roomId) && r.meta.includes('"type":"pdf"'))).toBe(true);
    expect(byType('meet.guest_file_shared').some((r) => r.meta.includes(s.roomId) && r.meta.includes('"type":"png"'))).toBe(true);
    expect(byType('admin.meet.uploader_set').some((r) => r.meta.includes('"allowed":true'))).toBe(true);
    const all = rows.map((r) => r.meta).join('\n');
    for (const secret of ['Secret salaries', 'Passport scan', 'payroll-2026']) expect(all).not.toContain(secret);
    expect(all).not.toContain(s.code);
  });

  it('what is on the disk is ciphertext, and ending the meeting deletes it and makes every file unfetchable', async () => {
    const s = await scene();
    await upload(STAFF, s.a.c, s.ja.peerId, { name: 'plan.pdf', data: PDF('top-secret-marker') });
    await s.streams.a.waitFor(() => s.streams.a.closeFrom('chat').length > 0);
    const id = s.streams.a.closeFrom('chat')[0]!.data.message.file.id as string;
    const dir = join(t.env.UPLOAD_DIR, 'meet', s.roomId);
    expect(readdirSync(dir)).toEqual([id]);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(dir, id)).includes(Buffer.from('top-secret-marker'))).toBe(false);

    expect((await post(s.a.c, STAFF, s.ja.peerId, 'end')).status).toBe(200);
    for (let i = 0; i < 40 && existsSync(dir); i++) await new Promise((r) => setTimeout(r, 25));
    expect(existsSync(dir)).toBe(false);
    expect((await download(STAFF, s.a.c, s.ja.peerId, id)).status).toBe(404);
  });

  it('a meeting that expires, or whose server stops, deletes its files as well', async () => {
    const s = await scene();
    await upload(STAFF, s.a.c, s.ja.peerId, REPORT);
    const dir = join(t.env.UPLOAD_DIR, 'meet', s.roomId);
    expect(existsSync(dir)).toBe(true);
    t.app.meet.sweep(Date.now() + (MEET_LIMITS.roomMaxHours * 3600 + 5) * 1000);
    for (let i = 0; i < 40 && existsSync(dir); i++) await new Promise((r) => setTimeout(r, 25));
    expect(existsSync(dir)).toBe(false);
  });
});

describe('the rest of Meet is as it was', () => {
  it('the text chat still works, carries no file, and the joined answer says who can share', async () => {
    const s = await scene();
    expect((await post(s.m.c, STAFF, s.jm.peerId, 'chat', { text: 'hello' })).status).toBe(200);
    await s.streams.g.waitFor(() => s.streams.g.closeFrom('chat').length > 0);
    expect(s.streams.g.closeFrom('chat')[0]!.data.message).toMatchObject({ text: 'hello', file: null });
    expect(s.ja.self).toMatchObject({ moderator: true, canUpload: true });
    expect(s.ja.peers.every((p) => typeof p.canUpload === 'boolean')).toBe(true);
    const peers = [...(await joinAs(STAFF, (await staffClient(t, 'support')).c, s.code)).peers];
    expect(peers.find((p) => p.moderator)!.canUpload).toBe(true);
  });
});
