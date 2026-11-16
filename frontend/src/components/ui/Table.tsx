import type { ReactNode, TableHTMLAttributes } from 'react';
import { EmptyState } from './Feedback';
import { Skeleton } from './Spinner';
import { t } from '../../i18n';

/** Scroll-safe wrapper around a plain <table>: write thead/tbody yourself. */
export function Table({ children, caption, className, ...rest }: TableHTMLAttributes<HTMLTableElement> & { caption: string }) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table className={`table${className ? ` ${className}` : ''}`} {...rest}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right';
  /** Extra class on the <td> (e.g. "num mono"). */
  className?: string;
}

export interface DataTableProps<T> {
  columns: Array<Column<T>>;
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  /** Accessible table name (screen readers). */
  caption: string;
  loading?: boolean;
  /** Making rows clickable also needs a real link/button in one cell for keyboard users. */
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
}

/** Declarative table with loading skeleton + empty state. */
export function DataTable<T>({ columns, rows, rowKey, caption, loading, onRowClick, empty }: DataTableProps<T>) {
  if (!loading && rows && rows.length === 0) return <div className="card">{empty ?? <EmptyState title={t('Nothing here yet')} />}</div>;
  return (
    <Table caption={caption}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={c.align === 'right' ? 'right' : undefined}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {loading || !rows
          ? Array.from({ length: 5 }, (_, i) => (
              <tr key={i}>
                {columns.map((c) => (
                  <td key={c.key}>
                    <Skeleton width={c.align === 'right' ? 60 : '70%'} />
                  </td>
                ))}
              </tr>
            ))
          : rows.map((r) => (
              <tr key={rowKey(r)} className={onRowClick ? 'clickable' : undefined} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} className={[c.align === 'right' && 'right', c.className].filter(Boolean).join(' ') || undefined}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
      </tbody>
    </Table>
  );
}
