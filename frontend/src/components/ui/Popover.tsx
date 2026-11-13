import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export interface PopoverProps {
  /** Accessible name of the trigger button. */
  label: string;
  /** Trigger content (an icon). */
  trigger: ReactNode;
  /** Accessible name of the popover panel. */
  panelLabel: string;
  children: ReactNode;
  triggerClassName?: string;
}

/** Disclosure popover (not a menu): a button toggles a labelled panel; ESC and outside click close it and focus returns to the button. */
export function Popover({ label, trigger, panelLabel, children, triggerClassName = 'icon-btn' }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', out);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="popover-wrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open && (
        <div id={id} role="region" aria-label={panelLabel} className="popover">
          {children}
        </div>
      )}
    </div>
  );
}
