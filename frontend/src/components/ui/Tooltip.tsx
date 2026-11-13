import { cloneElement, isValidElement, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';

export interface TooltipProps {
  content: ReactNode;
  /** A single focusable element (button, link, input…). It receives aria-describedby. */
  children: ReactElement<{ 'aria-describedby'?: string }>;
  placement?: 'bottom' | 'top';
}

/** Hover + keyboard-focus tooltip; dismissible with ESC. For disabled controls prefer aria-disabled so they stay focusable. */
export function Tooltip({ content, children, placement = 'bottom' }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  const child = isValidElement(children)
    ? cloneElement(children, { 'aria-describedby': open ? id : children.props['aria-describedby'] })
    : children;
  return (
    <span
      className={`tt${placement === 'top' ? ' tt-top' : ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {child}
      {open && (
        <span id={id} role="tooltip" className="tt-bubble">
          {content}
        </span>
      )}
    </span>
  );
}
