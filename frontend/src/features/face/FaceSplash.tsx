import { useEffect } from 'react';
import { LOGO_SRC } from '../../assets/brand';
import { t } from '../../i18n';

/** How long the opening screen of the identity video stays (ms). The page keeps loading behind it; `0` skips it (the tests do). */
export const splash = { ms: 1600 };

/** Shorter for a person who asked their system for less motion: the words are still read, nothing moves. */
const reducedMotion = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * The opening of the identity video: the logo and, quickly, two words. It tells nobody anything they need and takes nothing from the page: the session is
 * being read behind it, and the first screen appears the moment it ends. The words are an ordinary text (read out once by a screen reader).
 */
export function FaceSplash({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const ms = reducedMotion() ? Math.min(splash.ms, 900) : splash.ms;
    const id = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(id);
  }, [onDone]);
  return (
    <div className="face-splash" role="status">
      <img className="face-splash-logo" src={LOGO_SRC} width={88} height={88} alt="" />
      <p className="face-splash-words">
        {t('Security and Ease')
          .split(' ')
          .map((word, i) => (
            <span key={`${i}-${word}`} style={{ animationDelay: `${0.35 + i * 0.2}s` }}>
              {word}{' '}
            </span>
          ))}
      </p>
    </div>
  );
}
