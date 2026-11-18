import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../../test/helpers';
import { projectFiles } from './project';
import { projectName, zipFilename } from './variants';
import { readZip } from './zip-reader';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const ORIGIN = window.location.origin;
const open = async () => {
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url === '/api/developers/keys') return { body: { data: [] } };
    if (url === '/api/developers/webhooks') return { body: { data: [] } };
    return undefined;
  });
  const app = renderApp('/developers?tab=example');
  await screen.findByRole('heading', { level: 2, name: /Example project/ });
  return app;
};
const tree = () => within(screen.getByRole('navigation', { name: 'Project files' }));
const viewer = () => screen.getByRole('region', { name: /^Source of / });

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Example project tab', () => {
  it('is the fourth tab, lazy-loaded, and selected through ?tab=example', async () => {
    await open();
    const tabs = within(screen.getByRole('tablist', { name: 'Developer sections' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['API keys', 'Webhooks', 'Documentation', 'Example project']);
    expect(tabs[3]).toHaveAttribute('aria-selected', 'true');
  });

  it('explains why there is a server, that the key decides the mode, and where secret keys belong', async () => {
    await open();
    const text = document.body.textContent!;
    expect(text).toContain('Why there is a server file');
    expect(text).toContain('a secret key must never reach a browser');
    expect(text).toContain('The key decides');
    expect(text).toContain('The Test / Live switch in the header does not matter here');
    expect(text).toContain('Secret keys go in .env, never in the browser');
    expect(text).toContain('Node.js 18 or newer');
  });

  it('has the "Run it in 4 steps" panel with copyable commands and links', async () => {
    const user = userEvent.setup();
    await open();
    const steps = screen.getByRole('region', { name: 'Run it in 4 steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(4);
    expect(within(steps).getByRole('link', { name: /Developers > API keys/ })).toHaveAttribute('href', '/developers');
    expect(within(steps).getByRole('link', { name: 'http://localhost:3000' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(steps).getByRole('link', { name: /Test mode & test cards/ })).toHaveAttribute(
      'href',
      '/developers?tab=docs&doc=test-mode',
    );
    expect(steps.textContent).toContain(`CASHEW_BASE_URL is already set to ${ORIGIN}`);
    await user.click(within(steps).getByRole('button', { name: 'Copy setup commands' }));
    expect(await navigator.clipboard.readText()).toBe(
      `unzip ${zipFilename('card')}\ncd ${projectName('card')}\ncp .env.example .env\n# open .env and paste your test key after CASHEW_SECRET_KEY=`,
    );
    await user.click(within(steps).getByRole('button', { name: 'Copy start command' }));
    expect(await navigator.clipboard.readText()).toBe('node server.js');
  });

  it('shows the "How it works" flow diagram with the five calls', async () => {
    await open();
    const diagram = screen.getByRole('img', { name: /Example project flow/ });
    expect(diagram.textContent).toContain('POST /api/checkout');
    expect(diagram.textContent).toContain('POST /v1/payment-sessions');
    expect(diagram.textContent).toContain('GET /v1/payment-sessions/:id');
    expect(screen.getByText(/The secret key only exists in server.js/)).toBeInTheDocument();
  });

  it('lists the files as a tree (public/ folder) and shows server.js first', async () => {
    await open();
    const names = tree()
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual([
      'server.js',
      'package.json',
      '.env.example',
      'README.md',
      'index.html',
      'app.js',
      'complete.html',
      'complete.js',
      'style.css',
    ]);
    expect(tree().getByText('public/')).toBeInTheDocument();
    expect(tree().getByRole('button', { name: 'server.js' })).toHaveAttribute('aria-current', 'true');
    expect(viewer().textContent).toContain('CASHEW_SECRET_KEY');
  });

  it('shows each file exactly as it is (highlighting only adds spans) and copies exactly those bytes', async () => {
    const user = userEvent.setup();
    await open();
    for (const f of projectFiles(ORIGIN)) {
      await user.click(tree().getByRole('button', { name: f.path.replace('public/', '') }));
      expect(tree().getByRole('button', { name: f.path.replace('public/', '') })).toHaveAttribute('aria-current', 'true');
      expect(viewer().querySelector('pre code')!.textContent, f.path).toBe(f.content);
      expect(within(viewer()).getByRole('heading', { level: 3, name: f.path })).toBeInTheDocument();
      await user.click(within(viewer()).getByRole('button', { name: `Copy ${f.path}` }));
      await waitFor(async () => expect(await navigator.clipboard.readText(), f.path).toBe(f.content));
    }
  });

  it('highlights code with spans of text (never HTML)', async () => {
    await open();
    const code = viewer().querySelector('pre code')!;
    expect(code.querySelectorAll('span.hl-keyword').length).toBeGreaterThan(5);
    expect(code.querySelectorAll('span.hl-string').length).toBeGreaterThan(5);
    expect(code.querySelectorAll('span.hl-comment').length).toBeGreaterThan(3);
    expect(code.querySelector('script, iframe, img')).toBeNull();
    expect(viewer().querySelector('pre')).toHaveAttribute('aria-label', 'Source code of server.js');
  });

  it('downloads a zip built in the browser with exactly the files shown, each CRC valid', async () => {
    const user = userEvent.setup();
    await open();
    let blob: Blob | undefined;
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn((b: Blob) => {
          blob = b;
          return 'blob:zip';
        }),
        revokeObjectURL: vi.fn(),
      }),
    );
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    await user.click(screen.getByRole('button', { name: 'Download project (.zip)' }));
    expect(name).toBe('cashew-example-shop-card.zip');
    expect(blob!.type).toBe('application/zip');
    const bytes = await new Promise<Uint8Array>((res) => {
      const r = new FileReader();
      r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
      r.readAsArrayBuffer(blob!);
    });
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]); // "PK\x03\x04"
    const zip = readZip(bytes);
    const expected = projectFiles(ORIGIN);
    expect(zip.map((z) => z.name)).toEqual(expected.map((f) => `${projectName('card')}/${f.path}`));
    for (const [i, z] of zip.entries()) expect(new TextDecoder().decode(z.data), z.name).toBe(expected[i]!.content);
    expect(new TextDecoder().decode(zip.find((z) => z.name.endsWith('.env.example'))!.data)).toContain(`CASHEW_BASE_URL=${ORIGIN}`);
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:zip'));
  });

  it('never shows a real-looking secret key', async () => {
    const user = userEvent.setup();
    await open();
    for (const button of tree().getAllByRole('button')) await user.click(button);
    expect(document.body.textContent).not.toMatch(/sk_(test|live)_(?![A-Za-z0-9_-]*REPLACE)[A-Za-z0-9_-]{8,}/);
  });

  it('links to the Documentation tab', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Documentation tab' })).toHaveAttribute('href', '/developers?tab=docs');
  });
});
