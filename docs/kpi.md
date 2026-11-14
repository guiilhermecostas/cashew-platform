# KPI dashboard

The **KPI** tab (`/kpi`) answers "how is the business doing, and when/why?" for the mode selected in the header (Test or Live, never mixed). It is a
dashboard feature: the endpoint is **internal** (session cookie, same-origin), it is **not** part of the public `/v1` merchant API and does not appear in the
Developers documentation or the LLM kit.

Code: contract `shared/src/kpi.ts` (+ `kpi-analysis.ts`), API `backend/src/modules/kpi/`, web `frontend/src/features/kpi/`,
charts `frontend/src/components/charts/` (`BarChart`, `Heatmap`, `LineChart`).

## Definitions

All amounts are integers in minor units of **one currency** (USD or EUR, chosen in the page; there is no FX). All rates are derived from integers by the
shared helper `kpiRatios` (API insights and web cards use the same formulas) and are `null` ("—") when the denominator is 0.

| Term                    | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Payment                 | A row of `payments` (`succeeded`, `failed`, `refunded`). An unpaid checkout link is a `checkout_sessions` row and is **never** counted.                                                                                                                                                                                                                                                                                                              |
| Approved                | `succeeded` **or** `refunded` (a refunded payment was approved first: it counts in gross, count and approval rate; its refund is counted as a refund).                                                                                                                                                                                                                                                                                               |
| Rejected                | `failed`.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Gross volume            | Sum of `amount` of approved payments, before fees and refunds.                                                                                                                                                                                                                                                                                                                                                                                       |
| Fees                    | Sum of `fee` of approved payments (fees are not returned on refund).                                                                                                                                                                                                                                                                                                                                                                                 |
| Net volume              | Gross volume − fees. Refunds are reported separately, not subtracted.                                                                                                                                                                                                                                                                                                                                                                                |
| Approval rate           | approved / (approved + rejected).                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Average ticket          | gross volume / approved count (rounded to a whole minor unit).                                                                                                                                                                                                                                                                                                                                                                                       |
| Refund                  | A ledger entry of type `refund` (the ledger is the source of truth for money). A partial refund counts once; a payment refunded twice counts twice.                                                                                                                                                                                                                                                                                                  |
| Refunded amount         | Sum of refund entries **dated in the period** (cash basis: by refund date, not by the date of the original payment).                                                                                                                                                                                                                                                                                                                                 |
| Refund rate             | refunded amount / gross volume of the same period (can exceed 100% in a quiet period that refunds earlier sales).                                                                                                                                                                                                                                                                                                                                    |
| Time to refund          | Average of (refund time − time of the refunded payment) over the refunds of the period.                                                                                                                                                                                                                                                                                                                                                              |
| Payout ("saque")        | A row of `payouts`. Statuses `pending`, `in_transit`, `paid`, `failed`, `canceled` are payout statuses (unrelated to payment statuses). Status is resolved by elapsed time exactly like the payouts list, without writing.                                                                                                                                                                                                                           |
| Paid out                | Payouts with status `paid`, by request date. Time to arrive = `arrival_date − created_at` of paid test payouts, and `processed_at − created_at` (when staff completed it) of paid live ones. Between payouts = mean gap between the requests of payouts that are not `failed` or `canceled`. Series count those payouts by request date. Amounts are in the balance currency (the withdrawal is paid in USDT, [ADR-0017](adr/0017-usdt-payouts.md)). |
| Available / not settled | Reused from the balances module (`balancesFor`): never recomputed. Upcoming settlement = ledger entries with `available_on` in the next 7 local days, summed per day.                                                                                                                                                                                                                                                                                |
| Paying customer         | A distinct customer e-mail (case-insensitive, trimmed) with at least one approved payment in the period. Repeat customer = more than one such payment.                                                                                                                                                                                                                                                                                               |

**Periods.** `days` ∈ 7, 30, 90, 365 (UI: 7d, 30d, 90d, 12 months). The period is the last _N local days of the viewer's calendar, today included_; the comparison
period is the _N days before it_. Deltas are `(current − previous) / previous` (shown "New" when the previous value was 0, "—" when both are) and, for rates,
percentage points. Good/bad colouring: higher is good for volume, approved count, average ticket and approval rate; lower is good for rejections and refunds;
fees and payout totals carry no judgement (neutral).

**Time zone.** The browser sends its IANA zone (`tz`). The server accepts only well-formed names (≤ 64 chars, `^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$`),
resolves them with `Intl.DateTimeFormat`, and falls back to **UTC** for unknown zones (`timeZone` in the response says which one was used). Day boundaries, weekdays
and hours are computed per instant with the zone's real UTC offset, so daylight-saving days are 23 or 25 hours long and nothing is lost or counted twice. The
12-month view groups days in 7-day blocks counted back from today (the oldest block may be shorter).

## Endpoint

`GET /api/kpi` - session required, `Cache-Control: no-store`, rate limit 60/min/IP.

| Query      | Values                                                                             | Default |
| ---------- | ---------------------------------------------------------------------------------- | ------- |
| `mode`     | `test` \| `live` (live needs approved KYC: `403 live_mode_unavailable`, like Home) | `test`  |
| `days`     | `7` \| `30` \| `90` \| `365`                                                       | `30`    |
| `currency` | `USD` \| `EUR`                                                                     | `USD`   |
| `tz`       | IANA zone name                                                                     | `UTC`   |

The query is `.strict()`: unknown keys (including any account id), bad values or an oversized/malformed `tz` answer `400 validation_error`. The account is always the
session's. Response (`KpiReport`, validated by `KpiReportSchema` on the client): `totals {current, previous}`, `series[]` (per day/week: gross, fees, approved,
rejected, refund and payout figures), `weekdays[7]` (Mon first), `hours[24]`, `heatmap[7][24]` (approved payments; cells sum to `totals.current.approved`),
`topDays[≤5]`, `declines {reasons[], brands[]}`, `refunds {averageHoursToRefund, largest[≤5]}`, `payouts {byStatus[5], averageHoursToPaid, averageDaysBetween,
available, notSettled, upcoming[]}`, `customers {unique, repeat, payments}`, `insights[≤6]`.

## Privacy and white-label

- No customer e-mail, name or hash ever leaves the server: customers are counted in SQL and only three integers are returned. Refund rows carry the payment id,
  amount and date only.
- Raw failure codes are mapped to neutral reasons (`KPI_DECLINE_REASONS`, labels in `KPI_DECLINE_LABELS`); unknown codes become "other".
- Responses and the page never contain processor vocabulary; `backend/test/white-label.test.ts` and `frontend/src/test/whitelabel.test.tsx` scan them.
- The CSV download is built in the browser from the report on screen (aggregates only); cells are escaped against spreadsheet formula injection (`= + - @`, tab, CR).

## Queries and performance

Every statement is parameterised and filtered by `account_id`, `mode`, `currency` and a `created_at` range (`idx_payments_acct`, `idx_payouts_acct`,
`idx_ledger_acct`; `EXPLAIN QUERY PLAN` shows `SEARCH`, no scans). Sums, counts, brands, reasons and customers are aggregated in SQL; the current period's payments
are read once (4 columns) and bucketed in JS because daylight saving makes SQL date functions wrong. A 5,000-payment 12-month report builds in well under 500 ms
(asserted in `backend/test/kpi.test.ts`). If ledger-heavy accounts ever make the refund/upcoming queries slow, add an index
`ledger_entries(account_id, mode, currency, type, created_at)` in a new migration.

## Insights

`modules/kpi/insights.ts` turns the report into at most six plain sentences (volume change, approval movement, best weekday, busiest three hours, leading decline
reason, refund rate, repeat customers). Deterministic, no external service, silent when the sample is too small (e.g. fewer than 10 approved payments).

## Extending

1. Add the field to `KpiReportSchema` (`shared/src/kpi.ts`), 2. compute it in `aggregate.ts` (pure) or `queries.ts` (SQL), wire it in `service.ts`, with a
   test in `backend/test/kpi*.test.ts`, 3. add a component under `frontend/src/features/kpi/sections/` (`SectionCard` + `ChartBlock` give you the help text, the table
   alternative and the empty state), 4. extend the fixtures in `kpi.fixture.ts` and the web tests. For local data: `npm run seed:kpi -w @cashew/backend -- <email>` (development
   only; refuses to run in production) back-dates ~90 days of varied activity through the real services.
