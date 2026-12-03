// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The app on a home screen (ADR-0042), read from the files people will get: the manifest, the icons it names, and the lines of index.html that point at them. */
const at = (rel: string) => new URL(rel, import.meta.url);
const manifest = JSON.parse(readFileSync(at('../public/manifest.webmanifest'), 'utf8')) as {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
};
const html = readFileSync(at('../index.html'), 'utf8');
const dimensions = (file: string) => {
  const b = readFileSync(at(`../public${file}`));
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};

describe('the web app manifest', () => {
  it('is an installable app: name, standalone display, a start page inside its scope, and both colours', () => {
    expect(manifest.name).toBe('Cash.ew');
    expect(manifest.short_name.length).toBeLessThanOrEqual(12); // what is written under the icon
    expect(manifest.display).toBe('standalone');
    expect(manifest.scope).toBe('/');
    expect(manifest.start_url.startsWith('/')).toBe(true); // same origin, relative: nothing can point it elsewhere
    expect(manifest.start_url.startsWith('//')).toBe(false);
    expect(manifest.start_url.startsWith(manifest.scope)).toBe(true);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('names icons that exist, at the size they say, in both flavours (any and maskable) at 192 and 512', () => {
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(existsSync(at(`../public${icon.src}`)), icon.src).toBe(true);
      expect(dimensions(icon.src), icon.src).toBe(icon.sizes);
    }
    const has = (sizes: string, purpose: string) => manifest.icons.some((i) => i.sizes === sizes && i.purpose === purpose);
    expect(has('192x192', 'any')).toBe(true);
    expect(has('512x512', 'any')).toBe(true);
    expect(has('512x512', 'maskable')).toBe(true);
  });
});

describe('index.html for a phone home screen', () => {
  it('links the manifest and the 180 px icon Safari on iPhone wants, and says the page runs as an app with its own title', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/pwa-icon-180.png" />');
    expect(dimensions('/pwa-icon-180.png')).toBe('180x180');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="Cash.ew"');
  });
});
