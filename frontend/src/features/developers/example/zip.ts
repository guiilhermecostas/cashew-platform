/**
 * A tiny, dependency-free ZIP writer (method STORE = no compression). It is used to give merchants the example project as one file,
 * built in the browser: nothing is uploaded anywhere. Format reference: PKWARE APPNOTE 6.3 (local headers, central directory,
 * end-of-central-directory record). File names are UTF-8 (general purpose flag bit 11).
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3, the one ZIP uses). crc32("123456789") === 0xcbf43926. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  /** Forward-slash path inside the archive, e.g. "my-project/public/app.js". No leading slash, no "..". */
  path: string;
  content: string | Uint8Array;
}

const encoder = new TextEncoder();
const UTF8_FLAG = 0x0800;
const UNIX_FILE_0644 = (0o100644 << 16) >>> 0; // "made by Unix": unzip restores rw-r--r--

/** MS-DOS date and time fields (local time has no meaning in a zip, so UTC is used: the output is reproducible). */
function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

function assertSafePath(path: string): void {
  const bad =
    !path ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').some((p) => p === '' || p === '.' || p === '..');
  if (bad) throw new Error(`Unsafe path in zip: ${JSON.stringify(path)}`);
}

export function createZip(entries: readonly ZipEntry[], modified: Date = new Date()): Uint8Array {
  if (entries.length > 0xffff) throw new Error('Too many files for a zip');
  const { time, date } = dosDateTime(modified);
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  const push = (chunk: Uint8Array) => {
    chunks.push(chunk);
    offset += chunk.length;
  };

  for (const entry of entries) {
    assertSafePath(entry.path);
    const name = encoder.encode(entry.path);
    const data = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    if (data.length > 0xfffffffe) throw new Error('File too large for this zip writer');
    const crc = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header signature
    local.setUint16(4, 20, true); // version needed to extract
    local.setUint16(6, UTF8_FLAG, true);
    local.setUint16(8, 0, true); // method 0 = stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); // compressed size
    local.setUint32(22, data.length, true); // uncompressed size
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true); // extra field length

    const head = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x02014b50, true); // central directory header signature
    head.setUint16(4, (3 << 8) | 20, true); // made by: Unix, spec 2.0
    head.setUint16(6, 20, true);
    head.setUint16(8, UTF8_FLAG, true);
    head.setUint16(10, 0, true);
    head.setUint16(12, time, true);
    head.setUint16(14, date, true);
    head.setUint32(16, crc, true);
    head.setUint32(20, data.length, true);
    head.setUint32(24, data.length, true);
    head.setUint16(28, name.length, true);
    // 30 extra length, 32 comment length, 34 disk number, 36 internal attributes: all zero
    head.setUint32(38, UNIX_FILE_0644, true);
    head.setUint32(42, offset, true); // where this file's local header starts

    central.push(new Uint8Array(head.buffer), name);
    push(new Uint8Array(local.buffer));
    push(name);
    push(data);
  }

  const centralStart = offset;
  for (const part of central) push(part);
  const centralSize = offset - centralStart;

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // end of central directory signature
  end.setUint16(8, entries.length, true); // entries on this disk
  end.setUint16(10, entries.length, true); // entries in total
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));

  const out = new Uint8Array(offset);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
