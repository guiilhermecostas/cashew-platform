/** A tiny, independent ZIP reader for tests: walks the end record and the central directory and cross-checks every local header. */
const must = (ok: boolean, what: string): void => {
  if (!ok) throw new Error(`Invalid zip: ${what}`);
};

export function readZip(zip: Uint8Array) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.length - 22;
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd -= 1;
  must(eocd >= 0, 'end of central directory record');
  const count = v.getUint16(eocd + 10, true);
  must(v.getUint16(eocd + 8, true) === count, 'entry counts agree');
  const cdSize = v.getUint32(eocd + 12, true);
  const cdStart = v.getUint32(eocd + 16, true);
  must(cdStart + cdSize === eocd, 'central directory ends where the end record starts');

  const files: Array<{ name: string; data: Uint8Array; crc: number; time: number; date: number; flags: number; method: number }> = [];
  let p = cdStart;
  for (let i = 0; i < count; i += 1) {
    must(v.getUint32(p, true) === 0x02014b50, 'central directory signature');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));

    must(v.getUint32(local, true) === 0x04034b50, `local header of ${name}`);
    must(v.getUint16(local + 6, true) === flags, 'flags agree');
    must(v.getUint32(local + 14, true) === crc, 'CRC agrees');
    must(v.getUint32(local + 18, true) === csize, 'compressed size agrees');
    must(v.getUint32(local + 22, true) === usize, 'size agrees');
    const lname = new TextDecoder().decode(zip.subarray(local + 30, local + 30 + v.getUint16(local + 26, true)));
    must(lname === name, 'names agree');
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = zip.subarray(start, start + usize);
    must(csize === usize, 'stored: sizes equal');
    files.push({ name, data, crc, time: v.getUint16(p + 12, true), date: v.getUint16(p + 14, true), flags, method });
    p += 46 + nameLen + extraLen + commentLen;
  }
  must(p === cdStart + cdSize, 'central directory length');
  return files;
}
