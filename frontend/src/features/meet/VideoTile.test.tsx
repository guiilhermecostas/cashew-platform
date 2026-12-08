import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoTile } from './VideoTile';

/** A picture on the whole screen: the browser's full screen where there is one, the page's own expansion where there is not. */
const STATE = { audio: true, video: true, screen: false };
const tile = () => document.querySelector('.meet-tile') as HTMLElement;
const button = () => screen.getByRole('button', { name: /full screen/i });

afterEach(() => {
  delete (HTMLElement.prototype as { requestFullscreen?: unknown }).requestFullscreen;
  delete (document as { exitFullscreen?: unknown }).exitFullscreen;
  Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
});

describe('a picture on the whole screen', () => {
  it('without a native full screen (an iPhone) the picture is expanded by the page, and Escape or the button brings it back', async () => {
    render(<VideoTile name="Ana" stream={null} state={STATE} />);
    expect(button()).toHaveAccessibleName('Full screen: Ana');
    expect(button()).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(button());
    expect(tile()).toHaveAttribute('data-maximized');
    expect(button()).toHaveAccessibleName('Exit full screen');
    expect(button()).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('{Escape}');
    expect(tile()).not.toHaveAttribute('data-maximized');
    await userEvent.click(button());
    await userEvent.click(button());
    expect(tile()).not.toHaveAttribute('data-maximized');
  });

  it('a double click does the same as the button', async () => {
    render(<VideoTile name="Ana" stream={null} state={STATE} />);
    await userEvent.dblClick(tile());
    expect(tile()).toHaveAttribute('data-maximized');
    await userEvent.dblClick(tile());
    expect(tile()).not.toHaveAttribute('data-maximized');
  });

  it('with the browser’s full screen, asks the browser and follows it (also when the person leaves with Escape on their own)', async () => {
    const request = vi.fn(function (this: HTMLElement) {
      Object.defineProperty(document, 'fullscreenElement', { value: this, configurable: true });
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    HTMLElement.prototype.requestFullscreen = request;
    document.exitFullscreen = exit;
    render(<VideoTile name="Ana" stream={null} state={{ ...STATE, screen: true }} />);
    await userEvent.click(button());
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.contexts[0]).toBe(tile());
    expect(tile()).toHaveAttribute('data-maximized');
    await userEvent.click(button());
    expect(exit).toHaveBeenCalledTimes(1);
    expect(tile()).not.toHaveAttribute('data-maximized');
    // the browser leaves by itself (Escape): the button follows
    await userEvent.click(button());
    expect(tile()).toHaveAttribute('data-maximized');
    act(() => {
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(tile()).not.toHaveAttribute('data-maximized');
    expect(button()).toHaveAttribute('aria-pressed', 'false');
  });

  it('when the browser refuses full screen the picture is expanded in the page instead of nothing happening', async () => {
    HTMLElement.prototype.requestFullscreen = vi.fn(() => Promise.reject(new TypeError('denied')));
    render(<VideoTile name="Ana" stream={null} state={STATE} />);
    await userEvent.click(button());
    await act(async () => undefined);
    expect(tile()).toHaveAttribute('data-maximized');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(tile()).not.toHaveAttribute('data-maximized');
  });
});
