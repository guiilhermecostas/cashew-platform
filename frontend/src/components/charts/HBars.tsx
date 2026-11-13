import type { ReactNode } from 'react';
import { seriesColor } from './util';

export interface HBarRow {
  label: ReactNode;
  value: number;
  /** Text shown at the right, e.g. a formatted amount. */ display: ReactNode;
  color?: string;
}

/** Horizontal bar list (HTML/CSS, no SVG needed): label, proportional bar, value. */
export function HBars({ rows, max, ariaLabel }: { rows: HBarRow[]; max?: number; ariaLabel: string }) {
  const m = max ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="hbars" aria-label={ariaLabel} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {rows.map((r, i) => (
        <li className="hbar" key={i}>
          <div className="hbar-name">{r.label}</div>
          <div className="hbar-track" aria-hidden="true">
            <div className="hbar-fill" style={{ width: `${Math.max(1, (r.value / m) * 100)}%`, background: r.color ?? seriesColor(0) }} />
          </div>
          <div className="hbar-val">{r.display}</div>
        </li>
      ))}
    </ul>
  );
}
