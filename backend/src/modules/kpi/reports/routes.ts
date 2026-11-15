import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { KPI_REPORT_SCHEMAS, KPI_REPORT_TOPICS, KpiCompareQuerySchema, KpiReportQuerySchema, type KpiReportTopic } from '@cashew/shared';
import { AppError, parse } from '../../../lib/errors.js';
import { assertModeAllowed } from '../../payments/payments.js';
import { reportToCsv } from './csv.js';
import { compareReport, customersReport, feesReport, paymentsReport, payoutsReport, refundsReport, salesReport } from './topics.js';

/**
 * A per-ACCOUNT allowance on top of the route's per-IP rate limit: reports read a lot, so one account (however many IP addresses it uses)
 * may ask for at most `max` per window on this instance. In memory and bounded: an entry disappears when its window has passed.
 */
export class AccountLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}
  /** 0 when allowed, otherwise the seconds to wait. */
  take(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000));
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.every((t) => now - t >= this.windowMs)) this.hits.delete(k);
    return 0;
  }
}

/** `GET /api/kpi/<topic>` for every topic of the KPI page. Registered inside the session-guarded KPI plugin (the account comes from the session only). */
export function registerReportRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const limiter = new AccountLimiter(ctx.env.isTest ? 100_000 : 120, 60_000);

  const handle = async (topic: KpiReportTopic, req: FastifyRequest, reply: FastifyReply) => {
    const a = req.auth!;
    const wait = limiter.take(a.account.id);
    if (wait > 0)
      throw new AppError('rate_limited', 'Too many report requests. Please wait a moment and try again.', 429, undefined, {
        'retry-after': String(wait),
      });
    reply.header('cache-control', 'no-store');
    const now = new Date();
    let report: { meta: { mode: string; currency: string; period: { from: string; to: string } } } & Record<string, unknown>;
    let format: 'json' | 'csv';
    if (topic === 'compare') {
      const q = parse(KpiCompareQuerySchema, req.query);
      assertModeAllowed(a.account.kyc_status, q.mode);
      format = q.format;
      report = (await compareReport(ctx.db, a.account.id, q, now)) as never;
    } else {
      const q = parse(KpiReportQuerySchema, req.query);
      assertModeAllowed(a.account.kyc_status, q.mode);
      format = q.format;
      const build = {
        sales: salesReport,
        payments: paymentsReport,
        refunds: refundsReport,
        customers: customersReport,
        payouts: payoutsReport,
        fees: feesReport,
      }[topic];
      report = (await build(ctx.db, a.account.id, q, now)) as never;
    }
    // Whatever a statement returned, only the documented shape leaves the server.
    const safe = KPI_REPORT_SCHEMAS[topic].parse(report) as typeof report;
    if (format === 'json') return safe;
    const { text, truncated } = reportToCsv(safe);
    const name = `kpi-${topic}-${safe.meta.period.from}_${safe.meta.period.to}-${safe.meta.currency}-${safe.meta.mode}.csv`; // validated dates and enums only
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('x-content-type-options', 'nosniff');
    if (truncated) reply.header('x-csv-truncated', 'true');
    return reply.send(text);
  };

  for (const topic of KPI_REPORT_TOPICS)
    app.get(`/${topic}`, { config: { rateLimit: { max: ctx.env.isTest ? 600_000 : 240, timeWindow: '1 minute' } } }, (req, reply) =>
      handle(topic, req, reply),
    );
}
