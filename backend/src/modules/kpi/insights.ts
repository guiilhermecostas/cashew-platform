import {
  KPI_DECLINE_LABELS,
  KPI_WEEKDAYS,
  argMax,
  formatHour,
  hourWindow,
  kpiRatios,
  percentChange,
  safeRatio,
  type KpiInsight,
  type KpiReport,
} from '@cashew/shared';

export type InsightInput = Pick<KpiReport, 'totals' | 'weekdays' | 'hours' | 'declines' | 'customers'>;

/** Below these sample sizes a "pattern" is noise, so no sentence is produced. */
const MIN_APPROVED = 10;
const MIN_PROCESSED = 10;
const MAX_INSIGHTS = 6;

const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;

/**
 * Deterministic, plain-English observations computed from the report itself (no external service). The order is the order of
 * importance; at most six are returned. Each rule stays silent when the data is too thin to say anything honest.
 */
export function buildInsights(r: InsightInput): KpiInsight[] {
  const out: KpiInsight[] = [];
  const cur = r.totals.current;
  const prev = r.totals.previous;
  const now = kpiRatios(cur);
  const before = kpiRatios(prev);

  // Volume vs the previous period.
  const volume = percentChange(cur.gross, prev.gross);
  if (volume !== null && cur.approved >= 1 && Math.abs(volume) >= 1) {
    const up = volume > 0;
    out.push({
      id: 'volume-change',
      tone: up ? 'positive' : 'negative',
      text: `Sales volume is ${up ? 'up' : 'down'} ${Math.abs(volume).toFixed(1)}% vs the previous period.`,
    });
  }

  // Approval rate movement (percentage points).
  if (now.approvalRate !== null && cur.approved + cur.rejected >= MIN_PROCESSED) {
    if (before.approvalRate !== null && prev.approved + prev.rejected >= MIN_PROCESSED) {
      const pts = (now.approvalRate - before.approvalRate) * 100;
      if (Math.abs(pts) >= 0.5)
        out.push({
          id: 'approval-change',
          tone: pts > 0 ? 'positive' : 'negative',
          text: `Approval rate ${pts > 0 ? 'rose' : 'fell'} ${Math.abs(pts).toFixed(1)} pts vs the previous period (${pct(now.approvalRate, 1)} now).`,
        });
      else out.push({ id: 'approval-steady', tone: 'neutral', text: `Approval rate is steady at ${pct(now.approvalRate, 1)}.` });
    } else out.push({ id: 'approval-level', tone: 'neutral', text: `${pct(now.approvalRate, 1)} of payment attempts were approved.` });
  }

  // Best weekday.
  const dayGross = r.weekdays.map((d) => d.gross);
  const bestDay = argMax(dayGross);
  const grossShare = safeRatio(dayGross[bestDay] ?? 0, cur.gross);
  if (cur.approved >= MIN_APPROVED && bestDay >= 0 && grossShare !== null)
    out.push({
      id: 'best-day',
      tone: 'neutral',
      text: `Your best day is ${KPI_WEEKDAYS[bestDay]} (${pct(grossShare)} of volume).`,
    });

  // Busiest three hours.
  const peak = hourWindow(
    r.hours.map((h) => h.approved),
    3,
    'max',
  );
  const peakShare = peak ? safeRatio(peak.total, cur.approved) : null;
  if (peak && peakShare !== null && cur.approved >= MIN_APPROVED && peakShare >= 0.25)
    out.push({
      id: 'peak-hours',
      tone: 'neutral',
      text: `Most sales happen between ${formatHour(peak.start)} and ${formatHour(peak.end)} (${pct(peakShare)} of approved payments).`,
    });

  // Leading decline reason.
  const rejected = cur.rejected;
  const top = r.declines.reasons[0];
  if (top && rejected >= 3)
    out.push({
      id: 'top-decline',
      tone: 'neutral',
      text: `${KPI_DECLINE_LABELS[top.reason]} is the most common reason for rejected payments (${pct(top.count / rejected)}).`,
    });

  // Refunds.
  if (now.refundRate !== null && cur.refundCount > 0) {
    const high = now.refundRate >= 0.05;
    out.push({
      id: 'refund-rate',
      tone: high ? 'negative' : 'neutral',
      text: `Refunds are ${pct(now.refundRate, 1)} of sales volume (${cur.refundCount} ${cur.refundCount === 1 ? 'refund' : 'refunds'}).`,
    });
  }

  // Repeat customers.
  const repeat = safeRatio(r.customers.repeat, r.customers.unique);
  if (repeat !== null && r.customers.unique >= 5)
    out.push({
      id: 'repeat-customers',
      tone: repeat >= 0.2 ? 'positive' : 'neutral',
      text: `${pct(repeat)} of your customers paid more than once in this period.`,
    });

  return out.slice(0, MAX_INSIGHTS);
}
