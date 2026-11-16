import { useEffect, useRef, useState } from 'react';
import { CHARGEBACK_REASONS, CHARGEBACK_STATUSES, PAYMENT_SEARCH_MAX_LENGTH } from '@cashew/shared';
import { Button, Checkbox, Field, Icon, Input, Select } from '../../components/ui';
import { t } from '../../i18n';
import { useDebouncedCallback } from '../../lib/hooks';
import { RANGE_PRESETS, activePreset, presetRange, validateRange } from '../payments/filters';
import { normalizeSearch } from '../payments/PaymentFilterBar';
import { amountRangeProblem, hasActiveFilters, type ChargebackFilters, type FilterPatch } from './filters';
import { reasonLabel, statusLabel } from './sharedTexts';
import '../payments/payments.css';

const SEARCH_DEBOUNCE_MS = 300;
const FIELD_DEBOUNCE_MS = 400;

function SearchBox({ value, onCommit }: { value: string; onCommit: (q: string | undefined) => void }) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | undefined>();
  const committed = useRef(value);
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
  useEffect(() => {
    if (value === committed.current) return;
    committed.current = value;
    debounced.cancel();
    setText(value);
    setError(undefined);
  }, [value, debounced]);
  return (
    <Field label={t('Search chargebacks')} className="pay-search" error={error}>
      {(p) => (
        <div className="input-wrap">
          <input
            {...p}
            type="search"
            className="control"
            placeholder={t('Search by customer email, payment ID or chargeback ID')}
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
                setText('');
                debounced.flush('');
              }
            }}
          />
        </div>
      )}
    </Field>
  );
}

/** Two fields that commit together once both are valid (the opened range, the amount range). */
function useDraftPair(
  a: string | undefined,
  b: string | undefined,
  valid: (a: string, b: string) => boolean,
  commit: (a?: string, b?: string) => void,
) {
  const [draft, setDraft] = useState({ a: a ?? '', b: b ?? '' });
  const push = useDebouncedCallback((x: string, y: string) => commit(x || undefined, y || undefined), FIELD_DEBOUNCE_MS);
  useEffect(() => {
    push.cancel();
    setDraft({ a: a ?? '', b: b ?? '' });
  }, [a, b, push]);
  const edit = (key: 'a' | 'b', value: string) => {
    const next = { ...draft, [key]: value };
    setDraft(next);
    if (valid(next.a, next.b)) push.call(next.a, next.b);
    else push.cancel();
  };
  const apply = (x: string, y: string) => {
    push.cancel();
    setDraft({ a: x, b: y });
    commit(x || undefined, y || undefined);
  };
  return { draft, edit, apply };
}

export interface ChargebackFilterBarProps {
  filters: ChargebackFilters;
  onChange: (patch: FilterPatch) => void;
  onClear: () => void;
}

export function ChargebackFilterBar({ filters, onChange, onClear }: ChargebackFilterBarProps) {
  const dates = useDraftPair(
    filters.from,
    filters.to,
    (x, y) => validateRange(x || undefined, y || undefined) === null,
    (from, to) => onChange({ from, to }),
  );
  const amounts = useDraftPair(
    filters.min,
    filters.max,
    (x, y) => !amountRangeProblem(x || undefined, y || undefined),
    (min, max) => onChange({ min, max }),
  );
  const dateError = validateRange(dates.draft.a || undefined, dates.draft.b || undefined);
  const amountError = amountRangeProblem(amounts.draft.a || undefined, amounts.draft.b || undefined)
    ? t('The minimum must not be above the maximum')
    : undefined;
  const active = activePreset(filters.from, filters.to);
  return (
    <form role="search" aria-label={t('Filter chargebacks')} className="pay-filters" onSubmit={(e) => e.preventDefault()}>
      <div className="toolbar">
        <SearchBox value={filters.q ?? ''} onCommit={(q) => onChange({ q })} />
        <Select
          label={t('Status')}
          value={filters.status ?? ''}
          disabled={filters.needsResponse}
          options={[{ value: '', label: t('All statuses') }, ...CHARGEBACK_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))]}
          onChange={(e) => onChange({ status: e.target.value })}
        />
        <Select
          label={t('Reason')}
          value={filters.reason ?? ''}
          options={[{ value: '', label: t('All reasons') }, ...CHARGEBACK_REASONS.map((r) => ({ value: r, label: reasonLabel(r) }))]}
          onChange={(e) => onChange({ reason: e.target.value })}
        />
        <Select
          label={t('Currency')}
          value={filters.currency ?? ''}
          options={[
            { value: '', label: t('All currencies') },
            { value: 'USD', label: 'USD' },
            { value: 'EUR', label: 'EUR' },
          ]}
          onChange={(e) => onChange({ currency: e.target.value })}
        />
      </div>
      <div className="toolbar">
        <div className="pay-range" role="group" aria-labelledby="cb-range-label">
          <span id="cb-range-label" className="field-label">
            {t('Opened')}
          </span>
          <div className="pay-range-dates">
            <Input
              label={t('From')}
              hideLabel
              type="date"
              value={dates.draft.a}
              max={dates.draft.b || undefined}
              onChange={(e) => dates.edit('a', e.target.value)}
              autoComplete="off"
            />
            <span className="pay-range-sep" aria-hidden="true">
              –
            </span>
            <Input
              label={t('To')}
              hideLabel
              type="date"
              value={dates.draft.b}
              min={dates.draft.a || undefined}
              onChange={(e) => dates.edit('b', e.target.value)}
              autoComplete="off"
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
                dates.apply(r.from, r.to);
              }}
            >
              {t(p.label)}
            </Button>
          ))}
          <Button size="sm" variant="ghost" disabled={!dates.draft.a && !dates.draft.b} onClick={() => dates.apply('', '')}>
            {t('Clear')}
          </Button>
        </div>
        <div className="cb-amounts" role="group" aria-label={t('Amount')}>
          <Input
            label={t('Minimum amount')}
            inputMode="decimal"
            placeholder="0.00"
            value={amounts.draft.a}
            onChange={(e) => amounts.edit('a', e.target.value)}
            autoComplete="off"
            error={amountError}
          />
          <Input
            label={t('Maximum amount')}
            inputMode="decimal"
            placeholder="0.00"
            value={amounts.draft.b}
            onChange={(e) => amounts.edit('b', e.target.value)}
            autoComplete="off"
          />
        </div>
        <Checkbox
          label={t('Needs response only')}
          checked={!!filters.needsResponse}
          onChange={(e) => onChange({ needsResponse: e.target.checked ? 'true' : undefined })}
        />
      </div>
      {dateError && (
        <div role="alert" className="field-error pay-range-error">
          <Icon name="alert" />
          <span>{dateError}</span>
        </div>
      )}
      {hasActiveFilters(filters) && (
        <div className="row">
          <Button variant="ghost" size="sm" onClick={onClear}>
            {t('Clear filters')}
          </Button>
        </div>
      )}
    </form>
  );
}
