import { tn } from '../../i18n';
import { rangeToInstants, type PaymentFilters } from './filters';

/** Query parameters of `GET /api/pix-charges` for these filters (without mode, limit and cursor). */
export function pixFiltersToQuery(f: PaymentFilters) {
  return { q: f.q, status: f.pixStatus, ...rangeToInstants(f.from, f.to) };
}

/** Footer under the Pix list: there is no exact total (pending and expired charges are not payments), only what is loaded and whether more exists. */
export function pixResultsSummary(o: { shown: number; hasMore: boolean; filtered: boolean }): string {
  if (!o.hasMore)
    return o.filtered
      ? tn(o.shown, 'Showing {n} Pix charge matching your filters', 'Showing {n} Pix charges matching your filters')
      : tn(o.shown, 'Showing {n} Pix charge (all)', 'Showing {n} Pix charges (all)');
  return o.filtered
    ? tn(o.shown, 'Showing {n} Pix charge matching your filters', 'Showing {n} Pix charges matching your filters')
    : tn(o.shown, 'Showing {n} Pix charge', 'Showing {n} Pix charges');
}
