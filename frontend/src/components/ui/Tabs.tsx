import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem {
  id: string;
  label: ReactNode;
  /** Rendered in the tab panel when provided. */ content?: ReactNode;
}
export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
}

/** WAI-ARIA tabs (arrow keys, Home/End). Controlled. If items carry `content`, the active panel is rendered below. */
export function Tabs({ items, value, onChange, label }: TabsProps) {
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = items.findIndex((t) => t.id === value);
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % items.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = items.length - 1;
    if (n < 0) return;
    e.preventDefault();
    const id = items[n]!.id;
    onChange(id);
    refs.current[id]?.focus();
  };
  const active = items.find((t) => t.id === value);
  return (
    <div>
      <div className="tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
        {items.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            id={`${base}-tab-${t.id}`}
            role="tab"
            type="button"
            className="tab"
            aria-selected={t.id === value}
            aria-controls={`${base}-panel-${t.id}`}
            tabIndex={t.id === value ? 0 : -1}
            onClick={() => onChange(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {active?.content !== undefined && (
        <div
          id={`${base}-panel-${active.id}`}
          role="tabpanel"
          aria-labelledby={`${base}-tab-${active.id}`}
          className="tab-panel"
          tabIndex={0}
        >
          {active.content}
        </div>
      )}
    </div>
  );
}

export interface SegmentedProps<T extends string> {
  options: Array<{ value: T; label: ReactNode; disabled?: boolean }>;
  value: T;
  onChange: (v: T) => void;
  label: string;
}

/** Compact radio-group toggle (e.g. 7d / 30d / 90d). Arrow keys move the selection. */
export function Segmented<T extends string>({ options, value, onChange, label }: SegmentedProps<T>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const enabled = options.filter((o) => !o.disabled);
  const onKey = (e: KeyboardEvent) => {
    const i = enabled.findIndex((o) => o.value === value);
    let n = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % enabled.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + enabled.length) % enabled.length;
    if (n < 0) return;
    e.preventDefault();
    const v = enabled[n]!.value;
    onChange(v);
    refs.current[v]?.focus();
  };
  return (
    <div className="seg" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[o.value] = el;
          }}
          type="button"
          role="radio"
          className="seg-btn"
          aria-checked={o.value === value}
          aria-disabled={o.disabled || undefined}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => {
            if (!o.disabled) onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
