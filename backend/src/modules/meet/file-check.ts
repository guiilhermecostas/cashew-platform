import { MEET_LIMITS, meetFileType, type MeetFileType } from '@cashew/shared';
import { AppError } from '../../lib/errors.js';

/**
 * What a file shared in a meeting must be (ADR-0043, amended by ADR-0047). Judged on the NAME's extension AND on the first bytes: a program renamed
 * `report.pdf` is refused, and so is whatever the browser says it is (the declared type is never looked at). Nothing that runs and no page; pictures, videos
 * and archives (zip, 7z, rar) are allowed. The file is never opened, unpacked or executed here; it is stored encrypted and only ever handed back as a download.
 */
const startsWith = (data: Buffer, bytes: readonly number[], at = 0) => bytes.every((b, i) => data[at + i] === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

const PK = [0x50, 0x4b, 0x03, 0x04]; // the container of docx, xlsx, pptx, odt, ods, odp
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // the container of doc, xls, ppt

/** Programs and scripts, whatever their name says: refused even inside a "text" file. */
const PROGRAM_STARTS: ReadonlyArray<readonly number[]> = [
  [0x4d, 0x5a], // MZ: Windows programs and libraries
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0xfe, 0xed, 0xfa, 0xce],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe], // Mach-O
  [0xca, 0xfe, 0xba, 0xbe], // Java class / fat Mach-O
  ascii('#!'), // a script with an interpreter line
];

/** The brand of an ISO media file (`....ftypXXXX`): mp4, mov, 3gp, but also heic and avif share the container. */
const brand = (d: Buffer): string | null =>
  startsWith(d, ascii('ftyp'), 4) && d.length >= 12 ? d.subarray(8, 12).toString('latin1') : null;
const PICTURE_BRANDS = {
  heic: ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'],
  avif: ['avif', 'avis', 'mif1', 'msf1'],
} as const;
const isMedia = (d: Buffer) => brand(d) !== null;
const brandIn = (list: readonly string[]) => (d: Buffer) => list.includes(brand(d) ?? '');
const EBML = [0x1a, 0x45, 0xdf, 0xa3]; // webm, mkv

const SIGNATURES: Record<Exclude<MeetFileType, 'txt' | 'csv'>, (d: Buffer) => boolean> = {
  pdf: (d) => startsWith(d, ascii('%PDF-')),
  png: (d) => startsWith(d, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: (d) => startsWith(d, [0xff, 0xd8, 0xff]),
  jpeg: (d) => startsWith(d, [0xff, 0xd8, 0xff]),
  gif: (d) => startsWith(d, ascii('GIF87a')) || startsWith(d, ascii('GIF89a')),
  webp: (d) => startsWith(d, ascii('RIFF')) && startsWith(d, ascii('WEBP'), 8),
  doc: (d) => startsWith(d, OLE),
  xls: (d) => startsWith(d, OLE),
  ppt: (d) => startsWith(d, OLE),
  docx: (d) => startsWith(d, PK),
  xlsx: (d) => startsWith(d, PK),
  pptx: (d) => startsWith(d, PK),
  odt: (d) => startsWith(d, PK),
  ods: (d) => startsWith(d, PK),
  odp: (d) => startsWith(d, PK),
  bmp: (d) => startsWith(d, ascii('BM')),
  tif: (d) => startsWith(d, [0x49, 0x49, 0x2a, 0x00]) || startsWith(d, [0x4d, 0x4d, 0x00, 0x2a]),
  tiff: (d) => startsWith(d, [0x49, 0x49, 0x2a, 0x00]) || startsWith(d, [0x4d, 0x4d, 0x00, 0x2a]),
  heic: brandIn(PICTURE_BRANDS.heic),
  heif: brandIn(PICTURE_BRANDS.heic),
  avif: brandIn(PICTURE_BRANDS.avif),
  mp4: isMedia,
  m4v: isMedia,
  mov: isMedia,
  '3gp': isMedia,
  webm: (d) => startsWith(d, EBML),
  mkv: (d) => startsWith(d, EBML),
  avi: (d) => startsWith(d, ascii('RIFF')) && startsWith(d, ascii('AVI '), 8),
  mpg: (d) => startsWith(d, [0x00, 0x00, 0x01, 0xba]) || startsWith(d, [0x00, 0x00, 0x01, 0xb3]),
  mpeg: (d) => startsWith(d, [0x00, 0x00, 0x01, 0xba]) || startsWith(d, [0x00, 0x00, 0x01, 0xb3]),
  zip: (d) => startsWith(d, PK),
  '7z': (d) => startsWith(d, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
  rar: (d) => startsWith(d, ascii('Rar!')) && startsWith(d, [0x1a, 0x07], 4),
};

/** Plain text: valid UTF-8, no NUL (a binary file renamed `.txt`). */
const isText = (d: Buffer): boolean => {
  if (d.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(d);
    return true;
  } catch {
    return false;
  }
};

const rejected = (message: string, status = 400) => new AppError('file_rejected', message, status);

/**
 * The name a file is offered under for saving: the last part of whatever path the browser sent, without control characters, quotes, slashes, or leading
 * dots, collapsed spaces, at most `fileNameMax` characters with the extension kept. Falls back to `file.<ext>`.
 */
export function safeFileName(raw: string | undefined, ext: string): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}"<>|:*?]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim();
  const withExt = cleaned.toLowerCase().endsWith(`.${ext}`) ? cleaned : `${cleaned || 'file'}.${ext}`;
  if (withExt.length <= MEET_LIMITS.fileNameMax) return withExt;
  const stem = withExt.slice(0, withExt.length - ext.length - 1).trimEnd();
  return `${stem.slice(0, MEET_LIMITS.fileNameMax - ext.length - 1).trimEnd()}.${ext}`;
}

/** Accepts or refuses a file; returns the type and the name to keep. */
export function checkMeetFile(rawName: string | undefined, data: Buffer): { type: MeetFileType; name: string } {
  if (data.length === 0) throw rejected('The file is empty.');
  const limitMb = MEET_LIMITS.fileMaxBytes / 1024 / 1024;
  if (data.length > MEET_LIMITS.fileMaxBytes) throw rejected(`The file is larger than ${limitMb} MB.`, 413);
  const type = meetFileType(rawName ?? '');
  if (!type)
    throw rejected(
      'This kind of file cannot be shared here. Documents, spreadsheets, presentations, pictures, videos, text files and zip archives can.',
      415,
    );
  if (PROGRAM_STARTS.some((p) => startsWith(data, p))) throw rejected('This file is a program or a script and cannot be shared.', 415);
  const ok = type === 'txt' || type === 'csv' ? isText(data) : SIGNATURES[type](data);
  if (!ok) throw rejected('The content of this file is not what its name says.', 415);
  return { type, name: safeFileName(rawName, type) };
}
