import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';

/** A read-only line of text with a "Copy" button that says what it did. The clipboard API where there is one, a hidden textarea where there is not. */
export function CopyField({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        ta.remove();
      }
    }
    setDone(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(false), 1800);
  };
  return (
    <div className="lp-codebox">
      <code>{value}</code>
      <button type="button" className="lp-copy" onClick={() => void copy()}>
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V6a2 2 0 0 1 2-2h9" />
        </svg>
        {done ? t('Copied') : t('Copy')}
      </button>
      <span className="sr-only" role="status">
        {done ? t('Copied to clipboard') : ''}
      </span>
    </div>
  );
}
