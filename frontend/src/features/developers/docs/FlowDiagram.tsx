import { useId } from 'react';
import { tr } from './tr';
import { FLOW_DESCRIPTION, FLOW_NOTE, FLOW_STEPS } from './content/flow';

export interface FlowStep {
  actor: string;
  action: string;
}
export interface FlowDiagramProps {
  steps?: readonly FlowStep[];
  title?: string;
  description?: string;
  note?: string;
}

/**
 * How the pieces fit together. Plain SVG that follows the theme tokens; text lives in <text> so it scales and is selectable.
 * Defaults to the payment flow of the docs; the Example project tab passes its own steps (same look).
 */
const GAP = 29;

export function FlowDiagram({
  steps = FLOW_STEPS,
  title = 'Payment flow',
  description = FLOW_DESCRIPTION,
  note = FLOW_NOTE,
}: FlowDiagramProps) {
  const uid = useId();
  const W = steps.length > 4 ? 148 : 168;
  const width = steps.length * W + (steps.length - 1) * GAP;
  return (
    <figure className="docs-fig docs-flow">
      <svg
        viewBox={`0 0 ${width} 92`}
        role="img"
        aria-labelledby={`${uid}-title ${uid}-desc`}
        className="flow-svg"
        style={{ minWidth: Math.round(width * 0.74) }}
      >
        <title id={`${uid}-title`}>{tr(title)}</title>
        <desc id={`${uid}-desc`}>{tr(description)}</desc>
        <defs>
          <marker id={`${uid}-head`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
            <path d="M1 1l6 3-6 3z" className="flow-head" />
          </marker>
        </defs>
        {steps.map((s, i) => {
          const x = i * (W + GAP);
          return (
            <g key={i}>
              <rect x={x} y={14} width={W} height={60} rx={10} className="flow-box" />
              <text x={x + W / 2} y={40} textAnchor="middle" className="flow-title">
                {`${i + 1}. ${tr(s.actor)}`}
              </text>
              <text x={x + W / 2} y={58} textAnchor="middle" className="flow-sub">
                {tr(s.action)}
              </text>
              {i < steps.length - 1 && <path d={`M${x + W + 5} 44h${GAP - 10}`} className="flow-arrow" markerEnd={`url(#${uid}-head)`} />}
            </g>
          );
        })}
      </svg>
      <figcaption>{tr(note)}</figcaption>
    </figure>
  );
}
