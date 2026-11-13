import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, createZip } from './zip';
import { readZip } from './zip-reader';

describe('crc32', () => {
  it('matches the standard check value and the Node implementation', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
    const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31 + 7) & 0xff);
    expect(crc32(bytes)).toBe(nodeCrc32(bytes));
  });
});

describe('createZip', () => {
  const when = new Date(Date.UTC(2026, 10, 12, 13, 14, 16));
  const entries = [
    { path: 'demo/server.js', content: "console.log('olá, Cash.ew ✓');\n" },
    { path: 'demo/public/app.js', content: 'x'.repeat(10_000) },
    { path: 'demo/empty.txt', content: '' },
    { path: 'demo/bytes.bin', content: Uint8Array.from([0, 1, 2, 253, 254, 255]) },
    { path: 'demo/çãõ/ünï.txt', content: 'utf-8 name' },
  ];

  it('writes valid headers, UTF-8 names, folder paths and correct CRCs (parsed back with an independent reader)', () => {
    const files = readZip(createZip(entries, when));
    expect(files.map((f) => f.name)).toEqual(entries.map((e) => e.path));
    for (const [i, f] of files.entries()) {
      const source = entries[i]!.content;
      const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
      expect([...f.data], f.name).toEqual([...bytes]);
      expect(f.crc, f.name).toBe(nodeCrc32(bytes));
      expect(f.method).toBe(0); // stored
      expect(f.flags & 0x0800).toBe(0x0800); // UTF-8 names
    }
    expect(new TextDecoder().decode(files[0]!.data)).toContain('olá, Cash.ew ✓');
    // 2026-11-12 13:14:16 as MS-DOS date/time
    expect(files[0]!.date).toBe(((2026 - 1980) << 9) | (11 << 5) | 12);
    expect(files[0]!.time).toBe((13 << 11) | (14 << 5) | 8);
  });

  it('is reproducible and handles an empty archive', () => {
    expect([...createZip(entries, when)]).toEqual([...createZip(entries, when)]);
    expect(readZip(createZip([], when))).toEqual([]);
  });

  it('refuses unsafe paths (absolute, "..", backslashes, empty segments)', () => {
    for (const path of ['', '/etc/passwd', '../x', 'a/../../x', 'a\\b', 'a//b', './a', 'a/\0b'])
      expect(() => createZip([{ path, content: 'x' }]), path).toThrow(/Unsafe path/);
  });

  it('is accepted by the system unzip tool, when there is one', () => {
    const has = spawnSync('unzip', ['-v'], { stdio: 'ignore' });
    if (has.error || has.status !== 0) return;
    const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
    try {
      writeFileSync(join(dir, 'a.zip'), createZip(entries, when));
      const test = spawnSync('unzip', ['-tq', join(dir, 'a.zip')], { encoding: 'utf8' });
      expect(test.status, test.stdout + test.stderr).toBe(0);
      expect(test.stdout).toContain('No errors detected');
      const out = spawnSync('unzip', ['-q', join(dir, 'a.zip'), '-d', join(dir, 'out')], { encoding: 'utf8' });
      expect(out.status, out.stderr).toBe(0);
      expect(readFileSync(join(dir, 'out/demo/server.js'), 'utf8')).toBe("console.log('olá, Cash.ew ✓');\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
