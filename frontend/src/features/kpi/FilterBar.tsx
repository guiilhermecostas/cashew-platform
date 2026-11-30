import { useEffect, useState } from 'react';
import {
  KPI_BRANDS,
  KPI_COMPARE_MODES,
  KPI_GRANULARITIES,
  KPI_MIN_DAY,
  KPI_STATUS_FILTERS,
  SUPPORTED_PAYMENT_METHODS,
} from '@cashew/shared';
import { Button, Input, Segmented, Select } from '../../components/ui';
import { useOfferedCurrencies } from '../home/useOfferedCurrencies';
import { METHOD_LABEL } from '../payments/meta';
import {
  BRAND_LABEL,
  COMPARE_LABEL,
  GRANULARITY_LABEL,
  RANGE_LABEL,
  RANGE_PRESETS,
  STATUS_FILTER_LABEL,
  activeChips,
  majorToMinor,
  type KpiFilters,
  type RangePreset,
} from './filters';
import { useKpiFilters } from './useKpiFilters';
import { t } from '../../i18n';

/** Amount typed in major units: the filter is applied when the field loses focus or Enter is pressed (not on every keystroke). */
function AmountField({ label, value, onCommit }: { label: string; value: string | undefined; onCommit: (v: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  const bad = text.trim() !== '' && majorToMinor(text.trim()) === null;
  const commit = () => {
    const t = text.trim();
    if (t === '') onCommit(undefined);
    else if (majorToMinor(t) !== null) onCommit(t);
  };
  return (
    <Input
      label={label}
      value={text}
      inputMode="decimal"
      autoComplete="off"
      placeholder="0.00"
      error={bad ? t('Use a number such as 25 or 25.50') : undefined}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

/**
 * The filter bar shared by every sub-tab of the KPI page except the Overview (which keeps its own period and currency switches). It only edits the URL:
 * period (presets or custom dates), comparison, currency, bucket size, and under "More filters" method, card network, status and amount range.
 */
export function FilterBar({ compareBuilder = false }: { compareBuilder?: boolean }) {
  const { filters: f, period, comparison, update, reset } = useKpiFilters(compareBuilder);
  const chips = activeChips(f);
  const currencies = useOfferedCurrencies(f.currency);
  const [more, setMore] = useState(chips.length > 0);
  const set = (patch: Partial<{ [K in keyof KpiFilters]: KpiFilters[K] | undefined }>) => update(patch);

  return (
    <section className="card kpi-filters" aria-label={t('Report filters')}>
      <div className="kpi-filter-row">
        <Segmented
          label={t('Period')}
          value={f.range}
          onChange={(v: RangePreset) => set({ range: v })}
          options={RANGE_PRESETS.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
        />
        <Segmented
          label={t('Currency')}
          value={f.currency}
          onChange={(v) => set({ currency: v })}
          options={currencies.map((c) => ({ value: c, label: c }))}
        />
      </div>

      {f.range === 'custom' && (
        <div className="kpi-filter-row">
          <Input
            type="date"
            label={t('From')}
            value={f.from ?? ''}
            min={KPI_MIN_DAY}
            onChange={(e) => set({ from: e.target.value || undefined })}
          />
          <Input
            type="date"
            label={t('To')}
            value={f.to ?? ''}
            min={f.from ?? KPI_MIN_DAY}
            onChange={(e) => set({ to: e.target.value || undefined })}
          />
        </div>
      )}
      {!period.valid && (
        <p className="kpi-filter-error" role="alert">
          {period.error} {t('Showing the last 30 days.')}
        </p>
      )}

      <div className="kpi-filter-row">
        <Select
          label={t('Compare with')}
          value={f.compare}
          onChange={(e) => set({ compare: e.target.value as KpiFilters['compare'] })}
          options={KPI_COMPARE_MODES.map((m) => ({ value: m, label: COMPARE_LABEL[m] }))}
        />
        {f.compare === 'custom' && (
          <>
            <Input
              type="date"
              label={t('Compare from')}
              value={f.compareFrom ?? ''}
              min={KPI_MIN_DAY}
              onChange={(e) => set({ compareFrom: e.target.value || undefined })}
            />
            <Input
              type="date"
              label={t('Compare to')}
              value={f.compareTo ?? ''}
              min={f.compareFrom ?? KPI_MIN_DAY}
              onChange={(e) => set({ compareTo: e.target.value || undefined })}
            />
          </>
        )}
        <Select
          label={t('Group by')}
          value={f.granularity}
          onChange={(e) => set({ granularity: e.target.value as KpiFilters['granularity'] })}
          options={KPI_GRANULARITIES.map((g) => ({ value: g, label: GRANULARITY_LABEL[g] }))}
        />
        <Button size="sm" aria-expanded={more} aria-controls="kpi-more-filters" onClick={() => setMore((v) => !v)}>
          {more ? t('Fewer filters') : chips.length ? t('More filters ({n})', { n: chips.length }) : t('More filters')}
        </Button>
      </div>
      {comparison.error && (
        <p className="kpi-filter-error" role="alert">
          {comparison.error} {t('Comparing with the previous period.')}
        </p>
      )}

      {more && (
        <div id="kpi-more-filters" className="kpi-filter-row">
          <Select
            label={t('Payment method')}
            value={f.method ?? ''}
            onChange={(e) => set({ method: (e.target.value || undefined) as KpiFilters['method'] })}
            placeholder={t('All methods')}
            options={SUPPORTED_PAYMENT_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))}
          />
          <Select
            label={t('Card network')}
            value={f.brand ?? ''}
            onChange={(e) => set({ brand: (e.target.value || undefined) as KpiFilters['brand'] })}
            placeholder={t('All networks')}
            options={KPI_BRANDS.map((b) => ({ value: b, label: BRAND_LABEL[b] }))}
          />
          <Select
            label={t('Status')}
            value={f.status ?? ''}
            onChange={(e) => set({ status: (e.target.value || undefined) as KpiFilters['status'] })}
            placeholder={t('Any status')}
            options={KPI_STATUS_FILTERS.map((s) => ({ value: s, label: STATUS_FILTER_LABEL[s] }))}
          />
          <AmountField
            label={t('Smallest amount ({currency})', { currency: f.currency })}
            value={f.min}
            onCommit={(v) => set({ min: v })}
          />
          <AmountField label={t('Largest amount ({currency})', { currency: f.currency })} value={f.max} onCommit={(v) => set({ max: v })} />
        </div>
      )}

      {
        <div className="kpi-chips" aria-label={t('Active filters')}>
          {chips.map((c) => (
            <span key={c.id} className="kpi-chip">
              {c.label}
              <button
                type="button"
                className="kpi-chip-x"
                aria-label={t('Remove filter: {label}', { label: c.label })}
                onClick={() => set(c.clear)}
              >
                ×
              </button>
            </span>
          ))}
          <button type="button" className="link-btn" onClick={reset}>
            {t('Reset filters')}
          </button>
        </div>
      }
    </section>
  );
}
