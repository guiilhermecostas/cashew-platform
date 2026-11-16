import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flagUrl } from '../../lib/flags';
import { Icon } from './Icon';
import { t } from '../../i18n';

export interface CountryOption {
  code: string;
  name: string;
  /** Calling code without "+". */
  dial: string;
}

export function Flag({ code, size = 20 }: { code: string; size?: number }) {
  const url = flagUrl(code);
  const h = Math.round((size * 3) / 4);
  return url ? (
    <img className="flag" src={url} width={size} height={h} alt="" loading="lazy" decoding="async" draggable={false} />
  ) : (
    <span className="flag flag-missing" style={{ width: size, height: h }} aria-hidden="true" />
  );
}

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Accessible country picker (ARIA 1.2 combobox + listbox): the button shows the flag and calling code, the list shows
 * flag · name · +code, with type-to-filter and full keyboard support. Used by the phone input.
 */
export function CountrySelect({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: readonly CountryOption[];
  value: string;
  onChange: (code: string) => void;
  /** Accessible name of the control, e.g. "Phone country". */
  label: string;
  disabled?: boolean;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const current = options.find((o) => o.code === value) ?? options[0]!;
  const shown = useMemo(() => {
    const q = norm(query.trim().replace(/^\+/, ''));
    if (!q) return options;
    // Best matches first: ISO code, name prefix, a word's prefix, anywhere in the name, then the dialling code.
    const rank = (o: CountryOption): number => {
      const name = norm(o.name);
      if (o.code.toLowerCase() === q) return 0;
      if (name.startsWith(q)) return 1;
      if (name.split(/[\s-]+/).some((w) => w.startsWith(q))) return 2;
      if (name.includes(q)) return 3;
      if (o.dial.startsWith(q)) return 4;
      return 5;
    };
    return options
      .map((o) => [o, rank(o)] as const)
      .filter(([, r]) => r < 5)
      .sort((a, b) => a[1] - b[1]) // stable: keeps the alphabetical order inside each tier
      .map(([o]) => o);
  }, [options, query]);

  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    if (refocus) trigger.current?.focus();
  };
  const pick = (code: string) => {
    onChange(code);
    close();
  };

  // On open: start on the current country, focus the search box.
  useEffect(() => {
    if (!open) return;
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.code === value),
      ),
    );
    search.current?.focus();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);
  // Close on outside pointer / focus leaving the widget.
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (root.current && !root.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(shown.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(shown.length - 1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      setActive((i) => Math.min(shown.length - 1, i + 8));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 8));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = shown[active];
      if (o) pick(o.code);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // do not close a surrounding dialog
      close();
    } else if (e.key === 'Tab') close(false);
  };

  return (
    <div className="cselect" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="control cselect-btn"
        aria-label={t('{label}: {country} +{dial}', { label, country: current.name, dial: current.dial })}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Flag code={current.code} />
        <span className="cselect-dial num">+{current.dial}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="cselect-panel" onKeyDown={onKey}>
          <input
            ref={search}
            className="control cselect-search"
            type="search"
            role="combobox"
            aria-label={t('Search {label}', { label: label.toLowerCase() })}
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={shown[active] ? `${uid}-o-${shown[active]!.code}` : undefined}
            aria-autocomplete="list"
            placeholder={t('Search country or code')}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ul ref={list} id={listId} role="listbox" aria-label={label} className="cselect-list">
            {shown.length === 0 && <li className="cselect-empty">{t('No country found')}</li>}
            {shown.map((o, i) => (
              <li
                key={o.code}
                id={`${uid}-o-${o.code}`}
                role="option"
                aria-selected={o.code === value}
                data-index={i}
                className={`cselect-opt${i === active ? ' active' : ''}${o.code === value ? ' selected' : ''}`}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => pick(o.code)}
              >
                <Flag code={o.code} />
                <span className="cselect-name">{o.name}</span>
                <span className="cselect-code num">+{o.dial}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
