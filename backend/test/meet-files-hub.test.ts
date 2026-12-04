import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MEET_LIMITS, type MeetEvent } from '@cashew/shared';
import { AppError } from '../src/lib/errors.js';
import { MeetFiles } from '../src/modules/meet/files.js';
import { MeetHub, peerDto, type Member, type Room, type Sink } from '../src/modules/meet/hub.js';

/** Files in the chat (ADR-0043), the logic: who may share, what is counted, what is forgotten and when. The clock is the test's. */
const T0 = 1_700_000_000_000;
const SEC = 1000;
let n = 0;
const member = (name = `Member ${++n}`, over: Partial<Member> = {}): Member => ({
  identity: `s:stf_${name.replace(/\s/g, '')}`,
  name,
  sessionId: `ses_${name.replace(/\s/g, '')}`,
  realm: 'staff',
  kind: 'staff',
  moderator: false,
  ...over,
});
const admin = (name: string) => member(name, { moderator: true });
const guest = (name: string) =>
  member(name, { identity: `u:usr_${name}`, realm: 'merchant', kind: 'guest', userId: `usr_${name}`, sessionId: `gses_${name}` });
const sink = () => {
  const got: MeetEvent[] = [];
  const s: Sink = { send: (_id, e) => void got.push(e), close: () => undefined };
  return { s, got };
};
const failsWith = (fn: () => unknown, status: number) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).status).toBe(status);
    return;
  }
  throw new Error('expected a failure');
};
const KEY = Buffer.alloc(32, 7);
let fileN = 0;
const file = (size = 1000) => ({ id: (++fileN).toString(16).padStart(32, '0'), name: `f${fileN}.pdf`, size, key: KEY });

/** A meeting with an administrator (the host), a plain member and a guest, all attached. */
function scene() {
  const hub = new MeetHub();
  const host = admin(`Host${++n}`);
  const room = hub.create(host, { title: '', listed: true }, T0);
  hub.invite(hub.join(host, room.code, T0).peer, { all: true });
  const a = hub.join(host, room.code, T0).peer;
  const b = hub.join(member(`Bea${n}`), room.code, T0).peer;
  const g = hub.join(guest(`Gus${n}`), room.code, T0).peer;
  const seen = { a: sink(), b: sink(), g: sink() };
  hub.attach(a, seen.a.s, 0);
  hub.attach(b, seen.b.s, 0);
  hub.attach(g, seen.g.s, 0);
  return { hub, room, a, b, g, seen };
}

describe('who may share files', () => {
  it('an administrator always can; a plain member and a guest only after an administrator allows them', () => {
    const { hub, a, b, g } = scene();
    expect(hub.mayShare(a)).toBe(true);
    expect(hub.mayShare(b)).toBe(false);
    expect(hub.mayShare(g)).toBe(false);
    failsWith(() => hub.assertMayShare(b, 10, T0), 403);
    failsWith(() => hub.addFile(g, file(), T0), 403);
    hub.setUploader(a, b.id, true);
    hub.setUploader(a, g.id, true);
    expect(hub.mayShare(b)).toBe(true);
    expect(hub.mayShare(g)).toBe(true);
    hub.assertMayShare(b, 10, T0);
  });

  it('only an administrator decides, only for somebody who is there, and never for another administrator', () => {
    const { hub, room, a, b, g } = scene();
    failsWith(() => hub.setUploader(b, g.id, true), 403);
    failsWith(() => hub.setUploader(g, b.id, true), 403);
    failsWith(() => hub.setUploader(a, 'f'.repeat(32), true), 404);
    const other = hub.join(admin(`Other${++n}`), room.code, T0).peer;
    failsWith(() => hub.setUploader(a, other.id, false), 400); // an administrator can always share
    expect(peerDto(other).canUpload).toBe(true);
  });

  it('is shown to everybody at once, and only when it changes', () => {
    const { hub, a, b, seen } = scene();
    hub.setUploader(a, b.id, true);
    hub.setUploader(a, b.id, true); // again: nothing new to say
    for (const s of [seen.a, seen.b, seen.g]) {
      const ev = s.got.filter((e) => e.event === 'peer_files');
      expect(ev).toEqual([{ event: 'peer_files', data: { peerId: b.id, canUpload: true } }]);
    }
    hub.setUploader(a, b.id, false);
    expect(seen.g.got.filter((e) => e.event === 'peer_files').at(-1)).toEqual({
      event: 'peer_files',
      data: { peerId: b.id, canUpload: false },
    });
    expect(peerDto(b).canUpload).toBe(false);
  });

  it('hangs on who the person is, not on the tab: leaving and coming back keeps it, a newcomer is told, and it is taken away with the same call', () => {
    const { hub, room, a, b, seen } = scene();
    hub.setUploader(a, b.id, true);
    hub.leave(b, T0 + SEC);
    const again = hub.join(member(`Bea${n}`), room.code, T0 + 2 * SEC).peer;
    expect(hub.mayShare(again)).toBe(true);
    expect(seen.a.got.filter((e) => e.event === 'peer_joined').at(-1)).toMatchObject({ data: { peer: { canUpload: true } } });
    hub.setUploader(a, again.id, false);
    expect(hub.mayShare(again)).toBe(false);
  });

  it('a locked chat shares nothing, not even for somebody who was allowed (a file is a chat message); an administrator is never locked', () => {
    const { hub, a, b } = scene();
    hub.setUploader(a, b.id, true);
    hub.setLocks(a, b.id, ['chat'], true);
    expect(hub.mayShare(b)).toBe(false);
    failsWith(() => hub.assertMayShare(b, 10, T0), 403);
    hub.setLocks(a, 'all', ['chat'], true);
    expect(hub.mayShare(a)).toBe(true);
  });
});

describe('sharing', () => {
  it('a file becomes a chat message for everybody, with its name and size and no content; the id is what fetches it', () => {
    const { hub, a, seen } = scene();
    const f = file(2048);
    hub.assertMayShare(a, 2048, T0);
    const m = hub.addFile(a, f, T0);
    expect(m).toMatchObject({ from: a.id, name: a.name, text: '', file: { id: f.id, name: f.name, size: 2048 } });
    expect(JSON.stringify(m)).not.toContain(KEY.toString('hex')); // the key never leaves the room
    for (const s of [seen.a, seen.b, seen.g])
      expect(s.got.filter((e) => e.event === 'chat').at(-1)).toMatchObject({ data: { message: { file: { id: f.id } } } });
  });

  it('a newcomer sees the files of the latest messages; a file stays fetchable after its message scrolled out of the latest hundred', () => {
    const { hub, room, a } = scene();
    const f = file();
    hub.addFile(a, f, T0);
    for (let i = 0; i < MEET_LIMITS.chatHistory + 5; i++) hub.say(a, `m${i}`, T0 + (i + 1) * 10 * SEC);
    expect(room.chat.some((m) => m.file)).toBe(false);
    expect(hub.fileOf(room, f.id).name).toBe(f.name);
  });

  it('keeps at most so many per meeting and so many bytes, and says so before the body is read', () => {
    const { hub, room, a } = scene();
    for (let i = 0; i < MEET_LIMITS.filesPerRoom; i++) hub.addFile(a, file(10), T0 + i * 100 * SEC);
    failsWith(() => hub.assertMayShare(a, 10, T0 + 10_000 * SEC), 409);
    failsWith(() => hub.addFile(a, file(10), T0 + 10_000 * SEC), 409);
    const hub2 = scene();
    hub2.hub.addFile(hub2.a, file(MEET_LIMITS.fileBytesPerRoom - 5), T0);
    failsWith(() => hub2.hub.assertMayShare(hub2.a, 10, T0 + 1000 * SEC), 409);
    expect(room.files.size).toBe(MEET_LIMITS.filesPerRoom);
  });

  it('limits how fast one person shares (a burst), counted when the upload STARTS, and lets them go on after the window', () => {
    const { hub, a } = scene();
    for (let i = 0; i < MEET_LIMITS.fileBurst; i++) hub.assertMayShare(a, 10, T0 + i * SEC);
    try {
      hub.assertMayShare(a, 10, T0 + 5 * SEC);
      throw new Error('expected a failure');
    } catch (e) {
      expect((e as AppError).status).toBe(429);
      expect((e as AppError).headers?.['retry-after']).toBe(String(MEET_LIMITS.fileBurstSeconds));
    }
    hub.assertMayShare(a, 10, T0 + (MEET_LIMITS.fileBurstSeconds + 1) * SEC);
  });

  it('is checked again when the upload ends: somebody who lost the permission, or left, meanwhile shares nothing', () => {
    const { hub, a, b } = scene();
    hub.setUploader(a, b.id, true);
    hub.assertMayShare(b, 10, T0);
    hub.setUploader(a, b.id, false); // taken away while the file was on its way
    failsWith(() => hub.addFile(b, file(), T0), 403);
    hub.setUploader(a, b.id, true);
    hub.leave(b, T0);
    failsWith(() => hub.addFile(b, file(), T0), 404);
  });

  it("a file of another meeting, or one that never existed, is the same 'not found'", () => {
    const one = scene();
    const two = scene();
    const f = file();
    one.hub.addFile(one.a, f, T0);
    failsWith(() => two.hub.fileOf(two.room, f.id), 404);
    failsWith(() => one.hub.fileOf(one.room, 'e'.repeat(32)), 404);
  });
});

describe('what the meeting forgets, and when', () => {
  const gone = () => {
    const rooms: Room[] = [];
    return { rooms, hook: (r: Room) => void rooms.push(r) };
  };
  it('tells whoever keeps the bytes when the meeting is ended, expires, is left empty for too long, or the server stops', () => {
    const ended = scene();
    const g1 = gone();
    ended.hub.onRoomGone = g1.hook;
    ended.hub.end(ended.a);
    expect(g1.rooms).toEqual([ended.room]);

    const expired = scene();
    const g2 = gone();
    expired.hub.onRoomGone = g2.hook;
    expired.hub.sweep(T0 + (MEET_LIMITS.roomMaxHours * 3600 + 1) * SEC);
    expect(g2.rooms).toEqual([expired.room]);

    const empty = scene();
    const g3 = gone();
    empty.hub.onRoomGone = g3.hook;
    for (const p of [empty.a, empty.b, empty.g]) empty.hub.leave(p, T0 + SEC);
    empty.hub.sweep(T0 + (MEET_LIMITS.emptyGraceSeconds + 5) * SEC);
    expect(g3.rooms).toEqual([empty.room]);

    const stopping = scene();
    const g4 = gone();
    stopping.hub.onRoomGone = g4.hook;
    stopping.hub.closeAll();
    stopping.hub.closeAll(); // again: nothing is told twice
    expect(g4.rooms).toEqual([stopping.room]);
  });

  it('a failure while cleaning up never stops a meeting from ending', () => {
    const s = scene();
    s.hub.onRoomGone = () => {
      throw new Error('disk unplugged');
    };
    s.hub.end(s.a);
    expect(s.hub.find(s.room.code)).toBeNull();
  });
});

describe('the files on the disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cashew-meet-files-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const stub = (id: string) => ({ id }) as Room;
  const plain = Buffer.from('The launch date is the 14th. %PDF- confidential '.repeat(50));

  it('writes only ciphertext: the content is nowhere on the disk, and the name on the disk is random hex', async () => {
    const files = new MeetFiles(dir);
    const room = stub('a'.repeat(16));
    const { id, key } = await files.store(room, plain);
    expect(id).toMatch(/^[a-f0-9]{32}$/);
    const onDisk = readFileSync(join(dir, 'meet', room.id, id));
    expect(onDisk.includes(Buffer.from('launch date'))).toBe(false);
    expect(onDisk.length).toBe(plain.length + 12 + 16);
    expect(await files.read(room, id, key)).toEqual(plain);
  });

  it('cannot be read with another key, another meeting, a flipped byte, or after it was removed (all the same "not found")', async () => {
    const files = new MeetFiles(dir);
    const room = stub('b'.repeat(16));
    const { id, key } = await files.store(room, plain);
    const reject = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ status: 404 });
    await reject(files.read(room, id, Buffer.alloc(32, 1)));
    await reject(files.read(stub('c'.repeat(16)), id, key)); // the meeting is part of what is authenticated
    await reject(files.read(room, 'd'.repeat(32), key));
    await files.remove(room, id);
    await reject(files.read(room, id, key));
  });

  it('refuses any path that is not an id made here (nothing in a request ever reaches the disk as a path)', async () => {
    const files = new MeetFiles(dir);
    for (const [r, f] of [
      ['../..', 'a'.repeat(32)],
      ['a'.repeat(16), '../../x'],
      ['a'.repeat(16), 'a'.repeat(31)],
      ['g'.repeat(16), 'a'.repeat(32)],
    ] as const)
      await expect(files.read(stub(r), f, KEY)).rejects.toMatchObject({ status: 404 });
  });

  it('removing a meeting deletes everything it kept, and a start empties the whole folder', async () => {
    const files = new MeetFiles(dir);
    const a = stub('1'.repeat(16));
    const b = stub('2'.repeat(16));
    await files.store(a, plain);
    await files.store(a, plain);
    await files.store(b, plain);
    await files.removeRoom(a);
    expect(readdirSync(join(dir, 'meet'))).not.toContain(a.id);
    expect(readdirSync(join(dir, 'meet'))).toContain(b.id);
    await files.removeRoom(stub('../../etc'));
    await files.purgeAll();
    expect(readdirSync(join(dir, 'meet'))).toEqual([]);
  });
});
