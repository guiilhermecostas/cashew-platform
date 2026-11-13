import type { KpiReport } from '@cashew/shared';
import { SectionCard } from '../parts';

const WORD = { positive: 'Good news', negative: 'Worth a look', neutral: 'Note' } as const;

/** A few plain sentences written from the numbers on this page (computed on the server, no external service). */
export function InsightsSection({ r }: { r: KpiReport }) {
  return (
    <SectionCard
      id="kpi-insights"
      title="Insights"
      help="What stands out in this period, in plain words."
      empty={r.insights.length === 0 ? 'Insights appear once there is enough activity in this period.' : null}
    >
      <ul className="kpi-insights">
        {r.insights.map((i) => (
          <li key={i.id} className={`kpi-insight kpi-insight-${i.tone}`}>
            <span className="sr-only">{WORD[i.tone]}: </span>
            {i.text}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
