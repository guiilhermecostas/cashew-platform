import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaceSplash, splash } from './FaceSplash';
import { activate } from '../../i18n/runtime';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  splash.ms = 0;
});

describe('the opening of the identity video', () => {
  it('shows the logo and the three words, then hands over to the page when its time is up', () => {
    splash.ms = 1600;
    const done = vi.fn();
    render(<FaceSplash onDone={done} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Security and Ease');
    expect(status.querySelectorAll('span')).toHaveLength(3);
    expect(status.querySelector('img')).toHaveAttribute('alt', ''); // decoration: the words carry the meaning
    act(() => void vi.advanceTimersByTime(1599));
    expect(done).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('says it in Portuguese for a Portuguese page', () => {
    activate('pt-BR', [{ 'Security and Ease': 'Segurança e Facilidade' }] as never);
    splash.ms = 1600;
    render(<FaceSplash onDone={() => undefined} />);
    expect(screen.getByRole('status')).toHaveTextContent('Segurança e Facilidade');
  });

  it('is shorter for a person who asked for less motion, and stops its timer when it goes away early', () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    })) as never;
    splash.ms = 1600;
    const done = vi.fn();
    const view = render(<FaceSplash onDone={done} />);
    act(() => void vi.advanceTimersByTime(900));
    expect(done).toHaveBeenCalledTimes(1);
    window.matchMedia = matchMedia;
    const early = vi.fn();
    render(<FaceSplash onDone={early} />).unmount();
    act(() => void vi.advanceTimersByTime(5000));
    expect(early).not.toHaveBeenCalled();
    view.unmount();
  });
});
