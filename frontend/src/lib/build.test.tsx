import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The module reads its own build id once, so every test loads a fresh copy with the id it needs. */
async function load(buildId: string | undefined) {
  vi.resetModules();
  if (buildId === undefined) vi.stubGlobal('__BUILD_ID__', undefined);
  else vi.stubGlobal('__BUILD_ID__', buildId);
  return import('./build');
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('version skew between an open tab and the server', () => {
  it('flags a server that runs another build, once, and tells the listeners', async () => {
    const b = await load('aaaaaaaaaaaa');
    const seen = vi.fn();
    const off = b.subscribeStaleBuild(seen);
    b.noteServerBuild('bbbbbbbbbbbb');
    b.noteServerBuild('cccccccccccc');
    expect(b.isStaleBuild()).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('never flags the same build, a missing header, or a local (dev) build on either side', async () => {
    const same = await load('aaaaaaaaaaaa');
    same.noteServerBuild('aaaaaaaaaaaa');
    same.noteServerBuild(null);
    same.noteServerBuild('');
    same.noteServerBuild('dev');
    expect(same.isStaleBuild()).toBe(false);
    const local = await load(undefined);
    expect(local.BUILD_ID).toBe('dev');
    local.noteServerBuild('bbbbbbbbbbbb');
    expect(local.isStaleBuild()).toBe(false);
  });
});

describe('<StaleBuildNotice />', () => {
  it('shows nothing until a newer server is seen, then a polite, non-blocking prompt whose button reloads the page', async () => {
    const b = await load('aaaaaaaaaaaa');
    const { StaleBuildNotice } = await import('../components/StaleBuildNotice');
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(<StaleBuildNotice />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => b.noteServerBuild('bbbbbbbbbbbb'));
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent(/new version of Cash\.ew is available/i);
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
