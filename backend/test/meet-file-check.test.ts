import { describe, expect, it } from 'vitest';
import { MEET_FILE_TYPES, MEET_LIMITS, meetFileType } from '@cashew/shared';
import { AppError } from '../src/lib/errors.js';
import { checkMeetFile, safeFileName } from '../src/modules/meet/file-check.js';

/** What may be shared in a meeting (ADR-0043): judged by the name AND by the first bytes, never by what the browser says. */
const bytes = (...b: number[]) => Buffer.from([...b, ...new Array(32).fill(0x20)]);
const ascii = (s: string) => Buffer.from(`${s}${' '.repeat(32)}`);
const OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
const PK = bytes(0x50, 0x4b, 0x03, 0x04);
/** `....ftypBRAND`: the container of mp4, mov, 3gp, heic, avif. */
const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from(brand), Buffer.alloc(32)]);
const EBML = bytes(0x1a, 0x45, 0xdf, 0xa3);
const TIFF_LE = bytes(0x49, 0x49, 0x2a, 0x00);
const MPEG = bytes(0x00, 0x00, 0x01, 0xba);
const SAMPLES: Record<string, Buffer> = {
  pdf: ascii('%PDF-1.7'),
  png: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  jpg: bytes(0xff, 0xd8, 0xff, 0xe0),
  jpeg: bytes(0xff, 0xd8, 0xff, 0xe1),
  gif: ascii('GIF89a'),
  webp: Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(32)]),
  txt: ascii('hello, a plain note ✓'),
  csv: ascii('a,b\n1,2\n'),
  doc: OLE,
  xls: OLE,
  ppt: OLE,
  docx: PK,
  xlsx: PK,
  pptx: PK,
  odt: PK,
  ods: PK,
  odp: PK,
  bmp: ascii('BM'),
  tif: TIFF_LE,
  tiff: bytes(0x4d, 0x4d, 0x00, 0x2a),
  heic: ftyp('heic'),
  heif: ftyp('mif1'),
  avif: ftyp('avif'),
  mp4: ftyp('isom'),
  m4v: ftyp('M4V '),
  mov: ftyp('qt  '),
  '3gp': ftyp('3gp4'),
  webm: EBML,
  mkv: EBML,
  avi: Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('AVI LIST'), Buffer.alloc(32)]),
  mpg: MPEG,
  mpeg: bytes(0x00, 0x00, 0x01, 0xb3),
  zip: PK,
  '7z': bytes(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c),
  rar: Buffer.concat([Buffer.from('Rar!'), Buffer.from([0x1a, 0x07, 0x01, 0x00]), Buffer.alloc(32)]),
};
const refusal = (fn: () => unknown): AppError => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe('file_rejected');
    return e as AppError;
  }
  throw new Error('expected a refusal');
};

describe('what may be shared', () => {
  it.each(MEET_FILE_TYPES)('accepts a real .%s file', (ext) => {
    expect(checkMeetFile(`Quarterly report.${ext}`, SAMPLES[ext]!)).toEqual({ type: ext, name: `Quarterly report.${ext}` });
  });

  it('knows the sample of every allowed type (a new type needs its own check)', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...MEET_FILE_TYPES].sort());
  });

  it('refuses a file whose content is not what its name says (a PDF that is a picture, a spreadsheet that is plain text, a text that is binary)', () => {
    expect(refusal(() => checkMeetFile('a.pdf', SAMPLES.png!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.xlsx', SAMPLES.txt!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.docx', OLE)).status).toBe(415); // the old format under the new name
    expect(refusal(() => checkMeetFile('a.png', SAMPLES.jpg!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.txt', Buffer.from([0x68, 0x69, 0x00, 0x01]))).status).toBe(415); // a NUL: binary
    expect(refusal(() => checkMeetFile('a.csv', Buffer.from([0xff, 0xfe, 0xfd]))).status).toBe(415); // not UTF-8
  });

  it('refuses programs and scripts whatever they are called, even when the name and the rest look fine', () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]);
    const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(64)]);
    const macho = Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.alloc(64)]);
    const script = ascii('#!/bin/sh\nrm -rf ~');
    for (const [name, data] of [
      ['invoice.pdf', exe],
      ['invoice.png', elf],
      ['notes.txt', script],
      ['data.csv', exe],
      ['run.docx', macho],
    ] as const)
      expect(refusal(() => checkMeetFile(name, data)).message, name).toMatch(/program or a script/);
  });

  it('accepts the pictures, videos and archives people send (ADR-0047), and refuses each one that is another kind of file', () => {
    for (const ext of ['mp4', 'mov', 'webm', 'mkv', 'avi', 'zip', '7z', 'rar', 'heic', 'avif', 'bmp', 'tiff'])
      expect(checkMeetFile(`holiday.${ext}`, SAMPLES[ext]!).type, ext).toBe(ext);
    expect(refusal(() => checkMeetFile('a.mp4', SAMPLES.png!)).status).toBe(415); // a picture called a video
    expect(refusal(() => checkMeetFile('a.mp4', SAMPLES.zip!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.zip', SAMPLES.mp4!)).status).toBe(415); // a video called an archive
    expect(refusal(() => checkMeetFile('a.zip', SAMPLES.rar!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.rar', SAMPLES.zip!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.webm', SAMPLES.mp4!)).status).toBe(415);
    expect(refusal(() => checkMeetFile('a.heic', ftyp('isom'))).status).toBe(415); // a video called a picture: not a picture brand
    expect(refusal(() => checkMeetFile('a.avif', ftyp('heic'))).status).toBe(415);
    expect(
      refusal(() => checkMeetFile('a.avi', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).status,
    ).toBe(415);
  });

  it('never lets a program through inside a video, a picture or an archive name', () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]);
    for (const name of ['clip.mp4', 'photo.heic', 'bundle.zip', 'bundle.7z', 'bundle.rar'])
      expect(refusal(() => checkMeetFile(name, exe)).message, name).toMatch(/program or a script/);
  });

  it('refuses every kind that runs, opens as a page or hides other files (by the name alone)', () => {
    for (const name of [
      'a.exe',
      'a.sh',
      'a.bat',
      'a.js',
      'a.html',
      'a.htm',
      'a.svg',
      'a.tar',
      'a.gz',
      'a.jar',
      'a.apk',
      'a.dmg',
      'a.iso',
      'a.php',
      'a.py',
      'a.dll',
      'a.scr',
      'a.lnk',
      'a.msi',
      'a.vbs',
      'a.xml',
      'a.json',
      'a.docm',
      'a.xlsm',
      'noextension',
      '.pdf.',
      'a.pdf.exe',
    ])
      expect(refusal(() => checkMeetFile(name, SAMPLES.pdf!)).status, name).toBe(415);
  });

  it('refuses an empty file and one over the limit, and never looks at the type the browser declared', () => {
    expect(refusal(() => checkMeetFile('a.pdf', Buffer.alloc(0))).message).toMatch(/empty/);
    const big = Buffer.concat([ascii('%PDF-'), Buffer.alloc(MEET_LIMITS.fileMaxBytes)]);
    expect(refusal(() => checkMeetFile('a.pdf', big)).status).toBe(413);
    expect(checkMeetFile.length).toBe(2); // (name, data): there is no parameter for a declared content type
  });

  it('matches the extension without regard to case', () => {
    expect(meetFileType('REPORT.PDF')).toBe('pdf');
    expect(checkMeetFile('PHOTO.JPG', SAMPLES.jpg!).type).toBe('jpg');
    expect(meetFileType('a.pdf.exe')).toBeNull();
  });
});

describe('the name a file is offered under', () => {
  it('keeps a plain name, and adds the real extension when the name has none or another one', () => {
    expect(safeFileName('Budget 2026.xlsx', 'xlsx')).toBe('Budget 2026.xlsx');
    expect(safeFileName('Budget', 'xlsx')).toBe('Budget.xlsx');
    expect(safeFileName('', 'pdf')).toBe('file.pdf');
    expect(safeFileName(undefined, 'pdf')).toBe('file.pdf');
  });

  it('drops any path, control characters, quotes and characters a file system or a header would not take, and leading dots', () => {
    expect(safeFileName('C:\\Users\\me\\Desktop\\plan.pdf', 'pdf')).toBe('plan.pdf');
    expect(safeFileName('../../etc/passwd.txt', 'txt')).toBe('passwd.txt');
    expect(safeFileName('a"b<c>d|e:f*g?.pdf', 'pdf')).toBe('a b c d e f g .pdf');
    expect(safeFileName('line\nbreak\r.pdf', 'pdf')).toBe('line break .pdf');
    expect(safeFileName('...hidden.pdf', 'pdf')).toBe('hidden.pdf');
    expect(safeFileName('relatório final ✓.pdf', 'pdf')).toBe('relatório final ✓.pdf'); // other languages are fine
  });

  it('is never longer than the limit and keeps its extension', () => {
    const long = safeFileName(`${'x'.repeat(300)}.pdf`, 'pdf');
    expect(long.length).toBeLessThanOrEqual(MEET_LIMITS.fileNameMax);
    expect(long.endsWith('.pdf')).toBe(true);
  });
});
