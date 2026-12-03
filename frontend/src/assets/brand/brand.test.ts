// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The logo files: right size, light enough for every page load, transparent, and used through ONE constant. Read straight from the files. */
const at = (rel: string) => new URL(rel, import.meta.url);
const png = (rel: string) => {
  const b = readFileSync(at(rel));
  return {
    bytes: b.length,
    signature: b.subarray(0, 8).toString('hex'),
    width: b.readUInt32BE(16),
    height: b.readUInt32BE(20),
    colorType: b[25],
  };
};
const PNG_SIGNATURE = '89504e470d0a1a0a';
const RGBA = 6;

describe('the logo files', () => {
  it.each([
    ['./logo.png', 128, 40_000], // the app's screens: loaded on every page
    ['../../../public/favicon.png', 64, 20_000], // the browser tab
    ['../../../public/email-logo.png', 112, 40_000], // the top of every e-mail
  ])('%s is a %s px square RGBA png under %s bytes', (rel, size, max) => {
    const f = png(rel);
    expect(f.signature).toBe(PNG_SIGNATURE);
    expect([f.width, f.height]).toEqual([size, size]);
    expect(f.colorType).toBe(RGBA); // transparent: the logo sits on light and dark surfaces
    expect(f.bytes).toBeLessThan(max);
  });

  it('the master (1254 px, source only) is kept out of public/, which the server publishes as it is', () => {
    expect(png('./logocashew-master.png').width).toBeGreaterThanOrEqual(1024);
    const publicFiles = readdirSync(at('../../../public/'));
    expect(publicFiles.filter((f) => /logo/i.test(f)).sort()).toEqual(['email-logo.png']);
    for (const f of publicFiles) expect(statSync(at(`../../../public/${f}`)).size, f).toBeLessThan(400_000); // nothing heavy is served by accident
  });

  it('the app icons (home screen) are square, opaque-sized right, small, and the 1080 px master stays out of public/', () => {
    for (const [file, size] of [
      ['pwa-icon-180.png', 180],
      ['pwa-icon-192.png', 192],
      ['pwa-icon-512.png', 512],
    ] as const) {
      const f = png(`../../../public/${file}`);
      expect([f.width, f.height], file).toEqual([size, size]);
      expect(f.bytes, file).toBeLessThan(60_000);
    }
    expect(png('./pwalogoapp-master.png').width).toBeGreaterThanOrEqual(1024);
    expect(readdirSync(at('../../../public/'))).not.toContain('pwalogoapp.png');
  });

  it('every <img> of the logo uses LOGO_SRC: no component names the file by its address', () => {
    const files: string[] = [];
    const walk = (dir: URL) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const child = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
        if (e.isDirectory()) walk(child);
        else if (/\.(tsx?|css|html)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(child.pathname);
      }
    };
    walk(at('../../'));
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/["'`(]\/logo\.png/);
    expect(existsSync(at('../../../public/logo.png'))).toBe(false); // the old logo is gone, not hidden
    expect(readFileSync(at('../../../index.html'), 'utf8')).toContain('href="/favicon.png"');
  });
});
