import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mode } from '@cashew/shared';
import { useMode } from '../lib/mode';
import { ModeSwitch } from './ModeSwitch';

vi.mock('../lib/mode', () => ({ useMode: vi.fn() }));
const setMode = vi.fn();
const asMode = (mode: Mode, liveEnabled = true) => vi.mocked(useMode).mockReturnValue({ mode, setMode, liveEnabled });
beforeEach(() => setMode.mockReset());

describe('the Test / Live switch', () => {
  it('is one radio group with two radios; the current mode is checked and the pill says which side the thumb is on', () => {
    asMode('test');
    const { rerender } = render(<ModeSwitch />);
    const group = screen.getByRole('radiogroup', { name: 'Environment' });
    expect(group).toHaveAttribute('data-active', 'test');
    expect(screen.getByRole('radio', { name: 'Test' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Live' })).toHaveAttribute('aria-checked', 'false');
    asMode('live');
    rerender(<ModeSwitch />);
    expect(group).toHaveAttribute('data-active', 'live'); // the CSS moves the thumb from this attribute
    expect(screen.getByRole('radio', { name: 'Live' })).toHaveAttribute('aria-checked', 'true');
  });

  it('only the checked radio is in the Tab order (roving), and clicking the other side switches the mode', async () => {
    const user = userEvent.setup();
    asMode('test');
    render(<ModeSwitch />);
    expect(screen.getByRole('radio', { name: 'Test' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Live' })).toHaveAttribute('tabindex', '-1');
    await user.click(screen.getByRole('radio', { name: 'Live' }));
    expect(setMode).toHaveBeenCalledExactlyOnceWith('live');
  });

  it('works with the keyboard: arrows, Home and End switch the mode and move the focus with it', async () => {
    const user = userEvent.setup();
    asMode('test');
    render(<ModeSwitch />);
    screen.getByRole('radio', { name: 'Test' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(setMode).toHaveBeenLastCalledWith('live');
    expect(screen.getByRole('radio', { name: 'Live' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(setMode).toHaveBeenLastCalledWith('test');
    await user.keyboard('{End}');
    expect(setMode).toHaveBeenLastCalledWith('live');
    await user.keyboard('{Home}');
    expect(setMode).toHaveBeenLastCalledWith('test');
    await user.keyboard('{ArrowDown}{ArrowUp}');
    expect(setMode.mock.calls.map((c) => c[0])).toEqual(['live', 'test', 'live', 'test', 'live', 'test']);
    await user.keyboard('ax{Tab}'); // other keys are left alone
    expect(setMode).toHaveBeenCalledTimes(6);
  });

  it('Live is unavailable until the account is verified: it says why, never switches, and the keys skip it', async () => {
    const user = userEvent.setup();
    asMode('test', false);
    render(<ModeSwitch />);
    const live = screen.getByRole('radio', { name: 'Live' });
    expect(live).toHaveAttribute('aria-disabled', 'true');
    await user.hover(live);
    expect(await screen.findByText('Live mode unlocks once your identity is verified.')).toBeInTheDocument();
    await user.click(live);
    screen.getByRole('radio', { name: 'Test' }).focus();
    await user.keyboard('{ArrowRight}{End}');
    expect(setMode).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Test' })).toHaveFocus();
    expect(screen.getByRole('radiogroup', { name: 'Environment' })).toHaveAttribute('data-active', 'test');
  });

  it('a verified account has no tooltip to read', () => {
    asMode('live');
    render(<ModeSwitch />);
    expect(screen.queryByText('Live mode unlocks once your identity is verified.')).not.toBeInTheDocument();
  });
});
