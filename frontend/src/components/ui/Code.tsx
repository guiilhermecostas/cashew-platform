import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Icon } from './Icon';
import { t } from '../../i18n';

/** Copies `value` to the clipboard; announces "Copied" politely. */
export function CopyButton({
  value,
  label = t('Copy'),
  size = 'sm',
  variant = 'ghost',
}: {
  value: string;
  label?: string;
  size?: 'sm' | 'md';
  variant?: 'ghost' | 'secondary';
}) {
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
    <>
      <Button variant={variant} size={size} iconOnly onClick={() => void copy()} aria-label={label}>
        <Icon name={done ? 'check' : 'copy'} />
      </Button>
      <span className="sr-only" role="status">
        {done ? t('Copied to clipboard') : ''}
      </span>
    </>
  );
}

/** Monospace block with a copy button (API snippets, keys, webhook secrets). Rendered as text — never HTML. */
export function CodeBlock({
  code,
  label = t('Copy code'),
  children,
  preLabel,
}: {
  code: string;
  label?: string;
  /** Optional syntax-highlighted rendering of `code` (spans of text). `code` is still what gets copied. */
  children?: ReactNode;
  /** Accessible name of the scrollable block (a focusable region needs one). */
  preLabel?: string;
}) {
  return (
    <div className="code">
      <pre tabIndex={0} aria-label={preLabel}>
        <code>{children ?? code}</code>
      </pre>
      <span className="copy">
        <CopyButton value={code} label={label} />
      </span>
    </div>
  );
}
