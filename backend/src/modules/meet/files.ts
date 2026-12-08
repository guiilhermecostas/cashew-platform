import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { Errors } from '../../lib/errors.js';
import type { Room } from './hub.js';

/**
 * Where the files shared in a meeting live (ADR-0043): `<UPLOAD_DIR>/meet/<room id>/<file id>`, encrypted (AES-256-GCM) with a random key per file that is
 * kept ONLY in the meeting's memory (`RoomFile.key`). So:
 *  - the bytes on the disk are unreadable without the process that holds the key: a copy of the disk, a backup, a restart (which ends every meeting anyway)
 *    leave nothing to read;
 *  - the directory of a meeting is deleted when the meeting ends (any reason), and the whole `meet` directory is emptied when the server starts (a crash
 *    cannot leave files behind);
 *  - the names on disk are random hex; the person's own file name is only ever kept in memory and offered when the file is downloaded.
 * The ids that build a path are random hex made here, never taken from a request; `pathOf` still proves the path stays under the root.
 */
const IV = 12;
const TAG = 16;
const aad = (roomId: string, fileId: string) => Buffer.from(`cashew|meet|${roomId}|${fileId}`);

export class MeetFiles {
  private readonly root: string;
  constructor(uploadDir: string) {
    this.root = resolve(uploadDir, 'meet');
  }

  private pathOf(roomId: string, fileId: string): string {
    if (!/^[a-f0-9]{16}$/.test(roomId) || !/^[a-f0-9]{32}$/.test(fileId)) throw new Error('bad id');
    const p = resolve(this.root, roomId, fileId);
    if (!p.startsWith(this.root + sep)) throw new Error('path escapes the root');
    return p;
  }

  /** Empties the directory: run when the server starts. */
  async purgeAll(): Promise<void> {
    await rm(this.root, { recursive: true, force: true });
    await mkdir(this.root, { recursive: true, mode: 0o700 });
  }

  /** Encrypts and writes a file; returns what the meeting keeps (the id and the key). */
  async store(room: Room, data: Buffer): Promise<{ id: string; key: Buffer }> {
    const id = randomBytes(16).toString('hex');
    const key = randomBytes(32);
    const iv = randomBytes(IV);
    const c = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
    c.setAAD(aad(room.id, id));
    // Written in pieces (iv, ciphertext, tag): a file of tens of MB is not copied once more just to be glued together.
    const body = c.update(data);
    c.final(); // GCM has nothing left to flush; it must still be called before the tag exists
    await mkdir(join(this.root, room.id), { recursive: true, mode: 0o700 });
    const out = await open(this.pathOf(room.id, id), 'wx', 0o600);
    try {
      await out.writeFile(iv);
      await out.writeFile(body);
      await out.writeFile(c.getAuthTag());
    } finally {
      await out.close();
    }
    return { id, key };
  }

  /** The bytes of a file of this meeting. A file that is gone, or cannot be opened with its key, is the same "not found". */
  async read(room: Room, id: string, key: Buffer): Promise<Buffer> {
    try {
      const blob = await readFile(this.pathOf(room.id, id));
      const d = createDecipheriv('aes-256-gcm', key, blob.subarray(0, IV), { authTagLength: TAG });
      d.setAAD(aad(room.id, id));
      d.setAuthTag(blob.subarray(blob.length - TAG));
      const plain = d.update(blob.subarray(IV, blob.length - TAG));
      d.final(); // throws when the tag does not fit: a tampered or wrongly keyed file is "not found"
      return plain;
    } catch {
      throw Errors.notFound('This file does not exist or the meeting has ended.');
    }
  }

  async remove(room: Room, id: string): Promise<void> {
    await rm(this.pathOf(room.id, id), { force: true });
  }

  /** Deletes everything a meeting kept. Never throws: it is housekeeping. */
  async removeRoom(room: Room): Promise<void> {
    try {
      if (/^[a-f0-9]{16}$/.test(room.id)) await rm(join(this.root, room.id), { recursive: true, force: true });
    } catch {
      /* the next start empties the directory */
    }
  }
}
