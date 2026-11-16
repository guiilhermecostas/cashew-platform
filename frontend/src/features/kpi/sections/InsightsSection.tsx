import type { KpiReport } from '@cashew/shared';
import { numberFormatter } from '../../../lib/format';
import { SectionCard } from '../parts';
import { msg, t, tServer } from '../../../i18n';

const WORD = { positive: msg('Good news'), negative: msg('Worth a look'), neutral: msg('Note') } as const;

/** The server writes numbers with a point; in a language that uses a comma the sentence follows the language. */
function insightText(text: string): string {
  const out = tServer(text);
  const decimal = numberFormatter().format(1.5).charAt(1);
  return out === text || decimal === '.' ? out : out.replace(/(\d)\.(\d)/g, `$1${decimal}$2`);
}

/** A few plain sentences written from the numbers on this page (computed on the server, no external service). */
export function InsightsSection({ r }: { r: KpiReport }) {
  return (
    <SectionCard
      id="kpi-insights"
      title={t('Insights')}
      help={t('What stands out in this period, in plain words.')}
      empty={r.insights.length === 0 ? t('Insights appear once there is enough activity in this period.') : null}
    >
      <ul className="kpi-insights">
        {r.insights.map((i) => (
          <li key={i.id} className={`kpi-insight kpi-insight-${i.tone}`}>
            <span className="sr-only">{t(WORD[i.tone])}: </span>
            {insightText(i.text)}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
