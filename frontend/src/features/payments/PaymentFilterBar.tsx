import { useEffect, useRef, useState, type RefObject } from 'react';
import { PAYMENT_SEARCH_MAX_LENGTH, PAYMENT_STATUSES, PIX_STATUSES, PaymentSearchSchema, hasControlChars } from '@cashew/shared';
import { Button, Field, Icon, Input, Select } from '../../components/ui';
import { t, tServer } from '../../i18n';
import { useDebouncedCallback } from '../../lib/hooks';
import {
  RANGE_PRESETS,
  activePreset,
  filterChips,
  hasActiveFilters,
  presetRange,
  validateRange,
  type FilterParam,
  type PaymentFilters,
} from './filters';
import { methodFilterOptions } from './methodFilters';
import { STATUS_LABEL } from './meta';
import { PIX_STATUS_LABEL } from './pixLabels';

const SEARCH_DEBOUNCE_MS = 300;
const DATE_DEBOUNCE_MS = 400;

const statusOptions = () => [
  { value: '', label: t('All statuses') },
  ...PAYMENT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL(s) })),
];
/** The states of a Pix charge (the Pix list, `method=pix`). */
const pixStatusOptions = () => [
  { value: '', label: t('All statuses') },
  ...PIX_STATUSES.map((s) => ({ value: s, label: PIX_STATUS_LABEL(s) })),
];
const currencyOptions = () => [
  { value: '', label: t('All currencies') },
  { value: 'USD', label: 'USD' },
  { value: 'EUR', label: 'EUR' },
  { value: 'BRL', label: 'BRL' },
];

export type FilterPatch = Partial<Record<FilterParam, string | undefined>>;

/** What the search box sends: trimmed, control characters dropped. `error` explains why a text cannot be searched (nothing is sent then). */
export function normalizeSearch(raw: string): { value?: string; error?: string } {
  let clean = '';
  for (const ch of raw) if (!hasControlChars(ch)) clean += ch;
  clean = clean.trim();
  if (!clean) return {};
  const r = PaymentSearchSchema.safeParse(clean);
  return r.success ? { value: r.data } : { error: tServer(r.error.issues[0]?.message ?? t('This search cannot be used')) };
}

/** `/` focuses the search box, like most dashboards; it is ignored while typing somewhere or while a dialog is open. */
function useSlashToFocus(ref: RefObject<HTMLInputElement>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [ref]);
}

function SearchBox({
  value,
  onCommit,
  inputRef,
}: {
  value: string;
  onCommit: (q: string | undefined) => void;
  inputRef: RefObject<HTMLInputElement>;
}) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | undefined>();
  const committed = useRef(value); // the last search this box sent to the URL (or received from it)
  const send = (raw: string) => {
    const r = normalizeSearch(raw);
    setError(r.error);
    if (r.error) return;
    if ((r.value ?? '') !== committed.current) {
      committed.current = r.value ?? '';
      onCommit(r.value);
    }
  };
  const debounced = useDebouncedCallback(send, SEARCH_DEBOUNCE_MS);

  // The URL changed from outside (back/forward, "Clear filters", a chip): show it, and forget what was still being typed.
  useEffect(() => {
    if (value === committed.current) return;
    committed.current = value;
    debounced.cancel();
    setText(value);
    setError(undefined);
  }, [value, debounced]);

  const clear = () => {
    setText('');
    debounced.flush('');
    inputRef.current?.focus();
  };
  return (
    <Field label={t('Search payments')} className="pay-search" error={error}>
      {(p) => (
        <div className="input-wrap">
          <input
            {...p}
            ref={inputRef}
            type="search"
            className="control"
            placeholder={t('Search by email, description, amount or ID')}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={PAYMENT_SEARCH_MAX_LENGTH}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              debounced.call(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                debounced.flush(text);
              } else if (e.key === 'Escape' && text) {
                e.preventDefault();
                e.stopPropagation();
                clear();
              }
            }}
          />
          <span className="input-adorn">
            {text ? (
              <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t('Clear search')} onClick={clear}>
                <Icon name="close" size={14} />
              </button>
            ) : (
              <span className="pay-search-hint" aria-hidden="true">
                /
              </span>
            )}
          </span>
        </div>
      )}
    </Field>
  );
}

function DateRange({
  from,
  to,
  onCommit,
}: {
  from: string | undefined;
  to: string | undefined;
  onCommit: (from?: string, to?: string) => void;
}) {
  const [draft, setDraft] = useState({ from: from ?? '', to: to ?? '' });
  const error = validateRange(draft.from || undefined, draft.to || undefined);
  const commit = useDebouncedCallback((f: string, t: string) => onCommit(f || undefined, t || undefined), DATE_DEBOUNCE_MS);

  // Presets, chips, "Clear filters", back/forward: the URL is the truth. An invalid draft never reaches the URL, so it stays until fixed.
  useEffect(() => {
    commit.cancel();
    setDraft({ from: from ?? '', to: to ?? '' });
  }, [from, to, commit]);

  const edit = (key: 'from' | 'to', value: string) => {
    const next = { ...draft, [key]: value };
    setDraft(next);
    if (validateRange(next.from || undefined, next.to || undefined)) commit.cancel();
    else commit.call(next.from, next.to);
  };
  const apply = (f: string, t: string) => {
    commit.cancel();
    setDraft({ from: f, to: t });
    onCommit(f || undefined, t || undefined);
  };
  const active = activePreset(from, to);
  const errId = 'pay-range-err';
  const invalid = error ? { 'aria-describedby': errId, 'aria-invalid': true as const } : {};
  return (
    <>
      <div className="pay-range" role="group" aria-labelledby="pay-range-label">
        <span id="pay-range-label" className="field-label">
          {t('Created')}
        </span>
        <div className="pay-range-dates">
          <Input
            label={t('From')}
            hideLabel
            type="date"
            value={draft.from}
            max={draft.to || undefined}
            onChange={(e) => edit('from', e.target.value)}
            autoComplete="off"
            {...invalid}
          />
          <span className="pay-range-sep" aria-hidden="true">
            –
          </span>
          <Input
            label={t('To')}
            hideLabel
            type="date"
            value={draft.to}
            min={draft.from || undefined}
            onChange={(e) => edit('to', e.target.value)}
            autoComplete="off"
            {...invalid}
          />
        </div>
      </div>
      <div className="pay-presets" role="group" aria-label={t('Quick ranges')}>
        {RANGE_PRESETS.map((p) => (
          <Button
            key={p.id}
            size="sm"
            variant={active === p.id ? 'primary' : 'secondary'}
            aria-pressed={active === p.id}
            onClick={() => {
              const r = presetRange(p.id);
              apply(r.from, r.to);
            }}
          >
            {t(p.label)}
          </Button>
        ))}
        <Button size="sm" variant="ghost" disabled={!draft.from && !draft.to} onClick={() => apply('', '')}>
          {t('Clear')}
        </Button>
      </div>
      {error && (
        <div id={errId} role="alert" className="field-error pay-range-error">
          <Icon name="alert" />
          <span>{error}</span>
        </div>
      )}
    </>
  );
}

export interface PaymentFilterBarProps {
  filters: PaymentFilters;
  /** Applies a change to the URL (empty values remove the parameter). Changing a filter always restarts at the first page. */
  onChange: (patch: FilterPatch) => void;
  onClear: () => void;
}

/** Search box, status / currency / method selects, created range with presets, and the removable chips of what is applied. */
export function PaymentFilterBar({ filters, onChange, onClear }: PaymentFilterBarProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  useSlashToFocus(searchRef);
  const chips = filterChips(filters);
  const pix = filters.method === 'pix'; // the Pix list has its own states and only BRL
  return (
    <form role="search" aria-label={t('Filter payments')} className="pay-filters" onSubmit={(e) => e.preventDefault()}>
      <div className="toolbar">
        <SearchBox value={filters.q ?? ''} onCommit={(q) => onChange({ q })} inputRef={searchRef} />
        {pix ? (
          <Select
            label={t('Status')}
            value={filters.pixStatus ?? ''}
            options={pixStatusOptions()}
            onChange={(e) => onChange({ pixStatus: e.target.value })}
          />
        ) : (
          <Select
            label={t('Status')}
            value={filters.status ?? ''}
            options={statusOptions()}
            onChange={(e) => onChange({ status: e.target.value })}
          />
        )}
        {!pix && (
          <Select
            label={t('Currency')}
            value={filters.currency ?? ''}
            options={currencyOptions()}
            onChange={(e) => onChange({ currency: e.target.value })}
          />
        )}
        <Select
          label={t('Method')}
          value={filters.method ?? ''}
          options={methodFilterOptions()}
          // Pix is its own list: its states and its currency replace the payment status and currency filters, so they are cleared on the way in and out.
          onChange={(e) =>
            onChange(
              e.target.value === 'pix'
                ? { method: 'pix', status: undefined, currency: undefined }
                : { method: e.target.value, pixStatus: undefined },
            )
          }
        />
        <DateRange from={filters.from} to={filters.to} onCommit={(from, to) => onChange({ from, to })} />
      </div>
      {hasActiveFilters(filters) && (
        <ul className="pay-chips" aria-label={t('Active filters')}>
          {chips.map((c) => (
            <li key={c.clears.join()}>
              <span className="pay-chip">
                <span className="pay-chip-text">{c.label}</span>
                <button
                  type="button"
                  className="pay-chip-x"
                  aria-label={t('Remove filter {label}', { label: c.label })}
                  onClick={() => onChange(Object.fromEntries(c.clears.map((k) => [k, undefined])))}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            </li>
          ))}
          <li>
            <Button variant="ghost" size="sm" onClick={onClear}>
              {t('Clear filters')}
            </Button>
          </li>
        </ul>
      )}
    </form>
  );
}
