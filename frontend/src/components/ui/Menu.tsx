import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

const MenuCtx = createContext<() => void>(() => {});

export interface MenuProps {
  /** The trigger button's content (e.g. an <Avatar/>). */
  trigger: ReactNode;
  /** Accessible name of the trigger button. */
  label: string;
  children: ReactNode;
  align?: 'right' | 'left';
  /** Open upwards (for triggers at the bottom of the screen, e.g. the sidebar user card). */
  up?: boolean;
  /** Replace the default round icon-button look with your own trigger class (e.g. "user-card"). */
  triggerClassName?: string;
  /** Make the wrapper fill its row (full-width triggers). */
  block?: boolean;
}

/** Dropdown menu (role="menu"): arrow keys, Home/End, ESC and outside click close it; focus returns to the trigger. */
export function Menu({ trigger, label, children, align = 'right', up, triggerClassName, block }: MenuProps) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    // the ticked entry of a list of choices first (the current one), else the first entry
    (
      wrap.current?.querySelector<HTMLElement>('[role^="menuitem"][aria-checked="true"]') ??
      wrap.current?.querySelector<HTMLElement>('[role^="menuitem"]')
    )?.focus();
    const out = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    // every kind of entry: plain items, and the radio items of a list of choices (`menuitemradio`)
    const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    let n = -1;
    if (e.key === 'ArrowDown') n = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') n = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = items.length - 1;
    if (n >= 0) {
      e.preventDefault();
      items[n]?.focus();
    }
  };

  return (
    <div className={`menu-wrap${block ? ' menu-block' : ''}`} ref={wrap} onKeyDown={open ? onKey : undefined}>
      <button
        ref={btn}
        type="button"
        className={triggerClassName ?? 'btn btn-ghost btn-icon'}
        style={triggerClassName ? undefined : { borderRadius: 99 }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open && (
        <MenuCtx.Provider value={() => setOpen(false)}>
          <div id={id} role="menu" aria-label={label} className={`menu${align === 'left' ? ' menu-left' : ''}${up ? ' menu-up' : ''}`}>
            {children}
          </div>
        </MenuCtx.Provider>
      )}
    </div>
  );
}

/** The top of an account-style menu. `aside` sits to the right of the text (the language chip in the account menu). */
export const MenuHeader = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) =>
  aside ? (
    <div className="menu-head menu-head-row">
      <div className="menu-head-text">{children}</div>
      {aside}
    </div>
  ) : (
    <div className="menu-head">{children}</div>
  );
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <div className="menu-label" role="presentation">
    {children}
  </div>
);
export const MenuSeparator = () => <div className="menu-sep" role="separator" />;

export interface MenuItemProps {
  children: ReactNode;
  onSelect?: () => void;
  to?: string;
  danger?: boolean;
  icon?: ReactNode;
  /** Keep the menu open after selecting (e.g. theme options). */ keepOpen?: boolean;
  checked?: boolean;
}
export function MenuItem({ children, onSelect, to, danger, icon, keepOpen, checked }: MenuItemProps) {
  const close = useContext(MenuCtx);
  const cls = `menu-item${danger ? ' menu-item-danger' : ''}`;
  if (to)
    return (
      <Link role="menuitem" to={to} className={cls} onClick={close}>
        {icon}
        {children}
      </Link>
    );
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      className={cls}
      onClick={() => {
        onSelect?.();
        if (!keepOpen) close();
      }}
    >
      {icon}
      <span style={{ flex: 1 }}>{children}</span>
      {checked && <span aria-hidden="true">✓</span>}
    </button>
  );
}
