import { useRef, type KeyboardEvent } from 'react';
import type { Mode } from '@cashew/shared';
import { t } from '../i18n';
import { useMode } from '../lib/mode';
import { Tooltip } from './ui';

/**
 * The Test / Live switch of the header: a fully rounded pill with a thumb that SLIDES from one side to the other when the mode changes (the thumb is the pill's
 * `::before`, moved with `transform` from the `data-active` attribute: no layout work, and nothing animates on the first paint). It is a radio group, so the arrow
 * keys, Home and End switch the mode and move focus with it. Live stays unavailable (`aria-disabled`, with a tooltip that says why) until the account is verified:
 * the thumb never moves there, and the keys skip it.
 */
export function ModeSwitch() {
  const { mode, setMode, liveEnabled } = useMode();
  const refs = useRef<Record<Mode, HTMLButtonElement | null>>({ test: null, live: null });

  const choose = (next: Mode) => {
    if (next === 'live' && !liveEnabled) return;
    setMode(next);
    refs.current[next]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to: Partial<Record<string, Mode>> = {
      ArrowRight: 'live',
      ArrowDown: 'live',
      End: 'live',
      ArrowLeft: 'test',
      ArrowUp: 'test',
      Home: 'test',
    };
    const next = to[e.key];
    if (!next) return;
    e.preventDefault();
    choose(next);
  };

  const live = (
    <button
      ref={(el) => {
        refs.current.live = el;
      }}
      type="button"
      role="radio"
      aria-checked={mode === 'live'}
      aria-disabled={!liveEnabled || undefined}
      className="seg-btn"
      tabIndex={mode === 'live' ? 0 : -1}
      onClick={() => choose('live')}
    >
      {t('Live')}
    </button>
  );
  return (
    <div className="seg mode-switch" role="radiogroup" aria-label={t('Environment')} data-active={mode} onKeyDown={onKeyDown}>
      <button
        ref={(el) => {
          refs.current.test = el;
        }}
        type="button"
        role="radio"
        aria-checked={mode === 'test'}
        className="seg-btn"
        tabIndex={mode === 'test' ? 0 : -1}
        onClick={() => choose('test')}
      >
        {t('Test')}
      </button>
      {liveEnabled ? live : <Tooltip content={t('Live mode unlocks once your identity is verified.')}>{live}</Tooltip>}
    </div>
  );
}
