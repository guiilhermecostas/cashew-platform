import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMode } from '../../lib/mode';
import { detectTimeZone } from './format';
import { parseFilters, resolveCompare, resolvePeriod, toApiQuery, todayKey, writeFilters, type KpiFilters } from './filters';

/**
 * The filters of the KPI page as the components need them: the validated state from the URL, the period and comparison it resolves to (with any
 * problem described), the API query for the header's mode and the viewer's zone, and a setter that writes back to the URL (replace, not push).
 */
export function useKpiFilters(compareBuilder = false) {
  const { mode } = useMode();
  const [params, setParams] = useSearchParams();
  const tz = useMemo(detectTimeZone, []);
  const today = todayKey(tz);
  const filters = useMemo(() => parseFilters(params), [params]);
  const period = useMemo(() => resolvePeriod(filters, today), [filters, today]);
  const comparison = useMemo(() => resolveCompare(filters), [filters]);
  const query = useMemo(() => toApiQuery(filters, { mode, tz, today }, compareBuilder), [filters, mode, tz, today, compareBuilder]);
  const update = useCallback(
    (patch: Partial<{ [K in keyof KpiFilters]: KpiFilters[K] | undefined }>) => setParams((p) => writeFilters(p, patch), { replace: true }),
    [setParams],
  );
  /** Back to the defaults (the currency is a view choice, not a filter: it stays). */
  const reset = useCallback(
    () =>
      setParams(
        (p) => {
          const keep = parseFilters(p).currency;
          return writeFilters(new URLSearchParams(), { currency: keep });
        },
        { replace: true },
      ),
    [setParams],
  );
  return { filters, period, comparison, query, tz, mode, update, reset };
}
