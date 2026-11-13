import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Adds default padding. Omit when you use CardHeader/CardBody or a full-bleed Table. */
  padded?: boolean;
  as?: 'section' | 'div' | 'article';
}
export function Card({ padded, as: Tag = 'section', className, ...rest }: CardProps) {
  return <Tag className={`card${padded ? ' card-pad' : ''}${className ? ` ${className}` : ''}`} {...rest} />;
}

export function CardHeader({
  title,
  subtitle,
  actions,
  level = 2,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  level?: 2 | 3;
}) {
  const H = `h${level}` as 'h2' | 'h3';
  return (
    <div className="card-head">
      <div>
        <H>{title}</H>
        {subtitle && <div className="card-sub">{subtitle}</div>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}
export const CardBody = ({ children }: { children: ReactNode }) => <div className="card-body">{children}</div>;
export const CardFooter = ({ children }: { children: ReactNode }) => <div className="card-foot">{children}</div>;

export interface StatProps {
  label: ReactNode;
  value: ReactNode;
  /** Percentage change; sign decides the colour. Provide `deltaLabel` for context ("vs last 7 days"). */
  delta?: number;
  deltaLabel?: string;
  /** Extra footer content (e.g. a <Sparkline/>). */
  footer?: ReactNode;
  loading?: boolean;
}
/** KPI tile: label, big tabular number, optional delta. */
export function Stat({ label, value, delta, deltaLabel, footer, loading }: StatProps) {
  const tone = delta === undefined ? '' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {loading ? <span className="skeleton" style={{ width: 120, height: 28 }} aria-label="Loading" /> : value}
      </div>
      {(delta !== undefined || footer) && (
        <div className="stat-foot">
          {delta !== undefined && (
            <span className={`delta delta-${tone}`}>
              {delta > 0 ? '▲ ' : delta < 0 ? '▼ ' : ''}
              {Math.abs(delta).toFixed(1)}%
            </span>
          )}
          {deltaLabel && <span>{deltaLabel}</span>}
          {footer}
        </div>
      )}
    </div>
  );
}

/** Page title row: <h1>, optional subtitle and right-aligned actions. */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}
