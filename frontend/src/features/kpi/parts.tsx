import { useId, useState, type ReactNode } from 'react';
import { Icon, Skeleton, Tooltip } from '../../components/ui';
import type { DeltaView } from './format';
import { t } from '../../i18n';

/** Card with a title, a one-line "what this means" and (optionally) an empty state that replaces the content. */
export function SectionCard({
  id,
  title,
  help,
  empty,
  actions,
  children,
}: {
  id: string;
  title: string;
  help: string;
  /** When set, shown instead of the content (plain text, no decoration). */
  empty?: string | null;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="card kpi-sec" aria-labelledby={`${id}-title`} id={id}>
      <div className="kpi-sec-head">
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          <p className="card-sub">{help}</p>
        </div>
        {actions}
      </div>
      {empty ? <p className="kpi-empty">{empty}</p> : children}
    </section>
  );
}

export interface TableColumn {
  header: string;
  align?: 'right';
}

/**
 * One chart plus its table alternative. The table is always in the document (visually hidden for sighted users, read in order by
 * screen readers); "View as table" swaps it in place of the chart. Charts are never the only way to reach a number.
 */
export function ChartBlock({
  title,
  caption,
  columns,
  rows,
  controls,
  note,
  children,
}: {
  title?: string;
  /** Accessible name of the table. */
  caption: string;
  columns: TableColumn[];
  rows: ReactNode[][];
  controls?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  const uid = useId();
  return (
    <div className="kpi-block">
      <div className="kpi-block-head">
        {title && <h3>{title}</h3>}
        <div className="kpi-block-tools">
          {controls}
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={asTable}
            aria-controls={`${uid}-table`}
            onClick={() => setAsTable((v) => !v)}
          >
            {asTable ? t('Show chart') : t('View as table')}
          </button>
        </div>
      </div>
      {note && <p className="kpi-note">{note}</p>}
      <div hidden={asTable}>{children}</div>
      <div
        id={`${uid}-table`}
        className={asTable ? 'table-wrap' : 'sr-only'}
        {...(asTable ? { tabIndex: 0, role: 'region', 'aria-label': caption } : {})}
      >
        <table className="table kpi-table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.header} scope="col" className={c.align === 'right' ? 'right' : undefined}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} className={columns[j]?.align === 'right' ? 'right num' : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** ⓘ button whose tooltip explains how a number is calculated (hover and keyboard focus). */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children} placement="top">
      <button type="button" className="kpi-info" aria-label={t('About {label}', { label })}>
        <Icon name="info" size={13} />
      </button>
    </Tooltip>
  );
}

export function DeltaChip({ delta }: { delta: DeltaView }) {
  return (
    <span className={`kpi-delta kpi-delta-${delta.tone}`} title={delta.sr}>
      {delta.arrow && <span aria-hidden="true">{delta.arrow}</span>}
      <span aria-hidden="true">{delta.text}</span>
      <span className="sr-only">{delta.sr}</span>
    </span>
  );
}

/** Metric tile: label (+ definition tooltip), big number, optional delta vs the previous period and a caption. */
export function Tile({
  label,
  info,
  value,
  delta,
  caption,
  loading,
}: {
  label: string;
  info?: ReactNode;
  value: ReactNode;
  delta?: DeltaView;
  caption?: ReactNode;
  loading?: boolean;
}) {
  return (
    <article className="kpi-tile" aria-label={label} aria-busy={loading || undefined}>
      <span className="kpi-tile-label">
        {label}
        {info && <InfoTip label={label}>{info}</InfoTip>}
      </span>
      <div className="kpi-tile-value num">{loading ? <Skeleton width={90} height={22} /> : value}</div>
      <div className="kpi-tile-cap">
        {loading ? (
          <Skeleton width={70} height={12} />
        ) : (
          <>
            {delta && <DeltaChip delta={delta} />}
            {caption !== undefined && <span>{caption}</span>}
          </>
        )}
      </div>
    </article>
  );
}

/** "27% of volume"-style share for captions; "—" without a denominator. */
export const share = (n: number, d: number): string => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—');
