import { render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteError, isChunkLoadError } from './RouteError';

const Boom = ({ message }: { message: string }): JSX.Element => {
  throw new Error(message);
};
const renderWith = (message: string) =>
  render(
    <RouterProvider router={createMemoryRouter([{ path: '/', element: <Boom message={message} />, errorElement: <RouteError /> }])} />,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('RouteError', () => {
  it('detects stale-chunk errors from the different browsers', () => {
    for (const m of [
      'Importing a module script failed.',
      'Failed to fetch dynamically imported module: http://x/a.js',
      'error loading dynamically imported module: http://x/a.js',
      'Loading chunk 12 failed.',
    ])
      expect(isChunkLoadError(new Error(m)), m).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });

  it('shows a friendly screen, never the library page, and never leaks the error text', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWith('secret internal detail: c.pending.amount');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Cash.ew' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Unexpected Application Error|secret internal detail|pending\.amount/);
  });

  it('reloads once for a stale chunk, then not again within 30 s (no reload loop)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const first = renderWith('Importing a module script failed.');
    expect(screen.getByText('This page needs a refresh')).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
    first.unmount();
    renderWith('Importing a module script failed.');
    expect(reload).toHaveBeenCalledTimes(1); // cool-down: the manual button is the only way now
  });
});
