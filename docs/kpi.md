# KPI dashboard

The **KPI** page (`/kpi`) answers "how is the business doing, and when/why?" for the mode selected in the header (Test or Live, never mixed). It is organised
into **sub-tabs by topic** (`/kpi/overview`, `/kpi/sales`, `/kpi/payments`, `/kpi/refunds`, `/kpi/customers`, `/kpi/payouts`, `/kpi/fees`, `/kpi/compare`), all but the
Overview driven by one shared **filter bar** whose state lives in the URL. It is a dashboard feature: the endpoints are **internal** (session cookie, same-origin),
they are **not** part of the public `/v1` merchant API and do not appear in the Developers documentation or the LLM kit.

Code: contracts `shared/src/kpi.ts` (+ `kpi-analysis.ts`, the Overview) and `shared/src/kpi-reports.ts` (the topic reports and the filters), API
`backend/src/modules/kpi/` (the Overview) and `backend/src/modules/kpi/reports/` (the topic reports), web `frontend/src/features/kpi/`, charts
`frontend/src/components/charts/` (`BarChart`, `Heatmap`, `LineChart`, `HBars`).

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

## Sub-tabs, topic reports and filters

| Tab       | Answers                                                                                                                                                                                                         | Endpoint                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Overview  | The one-page summary above (its own period and currency switches).                                                                                                                                              | `GET /api/kpi`           |
| Sales     | Gross / net volume, fees, approved count and average ticket over time; by payment method and card network; ticket-size bands; best weekdays and hours.                                                          | `GET /api/kpi/sales`     |
| Payments  | Approval rate over time, why payments were rejected (neutral reasons), approval by method and network, and the checkout-link funnel (created → attempted → approved / declined).                                | `GET /api/kpi/payments`  |
| Refunds   | Refunded amount and count over time, refund rate, full vs partial, time from payment to refund (bands), by method and network.                                                                                  | `GET /api/kpi/refunds`   |
| Customers | Distinct customers, new vs returning, repeat rate, how often customers pay, and how concentrated the volume is. **Counts only**: never a name or an e-mail.                                                     | `GET /api/kpi/customers` |
| Payouts   | Withdrawals (gross, USDT sent, fees, waiting), by status and by network, time to paid, and the balance over time (available vs still settling).                                                                 | `GET /api/kpi/payouts`   |
| Fees      | Fees paid, effective rate, the percentage / fixed / untracked parts (from the rate stored with each payment), by method, and the withdrawal fees (in US dollars).                                               | `GET /api/kpi/fees`      |
| Compare   | A report builder: pick a **metric** (gross, net, fees, approved, rejected, approval rate, average ticket, refund amount / count / rate) and a **dimension** (total, over time, method, network, weekday, hour). | `GET /api/kpi/compare`   |

Every report starts with a `meta` block (topic, mode, currency, the zone used, the bucket size, the period, the comparison and which filters were applied or
ignored) and returns the period **and** its comparison computed with exactly the same filters.

**Filters** (one bar for all tabs but the Overview; every value is validated and falls back to its default when it is not allowed, so a hand-edited address never
breaks the page; nothing personal is ever in the URL):

| Filter            | URL parameter              | Values                                                                                                                            | Notes                                                                                                                                |
| ----------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Period            | `range`, `from`, `to`      | `7d` `30d` `90d` `12m` `this_month` `last_month` `custom` (dates as `YYYY-MM-DD`)                                                 | Local days of the viewer's zone, today included. At most **400 days**; an invalid custom range shows a message and the last 30 days. |
| Comparison        | `compare`, `cfrom`, `cto`  | `previous` (the equal-length period right before) · `year` (the same dates one year earlier, 29 Feb → 28 Feb) · `custom` · `none` | A custom comparison is also limited to 400 days; an unusable one falls back to `previous` with a message.                            |
| Group by          | `gran`                     | `auto` · `day` · `week` (Monday first) · `month`                                                                                  | `auto`: day up to 62 days, week up to 270 days, month beyond. The first and the last bucket may be partial.                          |
| Currency          | `currency`                 | `USD` · `EUR`                                                                                                                     | Amounts are never added across currencies.                                                                                           |
| Payment method    | `method`                   | the methods of `SUPPORTED_PAYMENT_METHODS` (data-driven: a new method appears here by itself)                                     |                                                                                                                                      |
| Card network      | `brand`                    | `visa` · `mastercard` · `other` (payments without a card network)                                                                 |                                                                                                                                      |
| Status            | `status`                   | `approved` · `rejected` · `refunded` (payments fully refunded)                                                                    |                                                                                                                                      |
| Amount            | `min`, `max`               | typed in major units (`12.50`), sent as minor units (`minAmount`, `maxAmount`); both edges are included                           |                                                                                                                                      |
| Mode              | _the header's Test / Live_ |                                                                                                                                   | Part of every request and of every cache key.                                                                                        |
| Metric, breakdown | `metric`, `dim`            | the allow-lists above (Compare only)                                                                                              |                                                                                                                                      |

A topic ignores a filter that makes no sense for it, and **says so** (`meta.ignored`, shown above the report):

| Topic     | Filters used                    | Why the others are left out                                                                                                                                       |
| --------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sales     | method, network, status, amount |                                                                                                                                                                   |
| Payments  | method, network, amount         | An approval report needs both outcomes: a status filter would hide one. The funnel only follows the amount filter (a checkout link has no method or network yet). |
| Refunds   | method, network, amount         | These apply to the **refunded payment**. Status is not used.                                                                                                      |
| Customers | method, network, amount         | "New" and "returning" never depend on a filter: the first payment is looked up over all approved payments.                                                        |
| Payouts   | none                            | A withdrawal has no method, network of card or status of payment.                                                                                                 |
| Fees      | method, network, status, amount |                                                                                                                                                                   |
| Compare   | method, network, status, amount | Refund metrics ignore the status filter, like the Refunds tab.                                                                                                    |

**Definitions added by the topic reports** (the table above still applies):

- **Buckets.** `day`, `week` (the Monday of the week, in the viewer's zone) or `month` (the 1st). Bucketing is done by PostgreSQL in the viewer's zone, so daylight-saving
  days are 23 or 25 hours long and every payment lands on the day it really happened on. Empty buckets are real zeros.
- **Comparison alignment.** The two periods are matched bucket by bucket (the 3rd day of one with the 3rd day of the other). Deltas are `(a − b) / b` in percent
  (`null`, shown "—" or "New", when `b` is 0) and, for rates, percentage points. Colour follows the metric: more volume, approvals and average ticket are good; more
  rejections, fees, refunds and withdrawal fees are bad.
- **Ticket bands.** Approved payments by amount: under 10, 10–25, 25–50, 50–100, 100–250, 250–500, 500–1000 and above (in the currency's major units).
- **Checkout funnel.** Links created in the period, by what became of them: open (not yet expired), expired, reached a payment attempt and, of those, approved or declined.
  Payments created without a link (the simulated test payments) are not part of the funnel.
- **Full vs partial refunds.** A refund event on a payment that is now fully refunded counts as full, any other as partial. Time to refund bands: under 1 hour, 1 day, 7 days, 30 days, longer.
- **New and returning customers.** New = the customer's first approved payment ever falls in the period; returning = they had paid before it. Repeat = more than one
  approved payment in the period. Frequency buckets: 1, 2, 3, 4–5, 6+. Concentration = the share of the volume from the biggest 10 customers and from the biggest 10 %; it is
  **withheld** while there are fewer than 5 payments with a customer (and one customer would read as 100 %).
- **Withdrawals.** Failed and canceled withdrawals came back to the balance and are not counted as withdrawn. Fees are in US cents (the fee is always charged in dollars),
  USDT amounts are in cents of USDT. A test withdrawal follows the simulated clock; a live one is exactly what staff stored.
- **Balance over time.** The ledger balance at the end of each bucket: _available_ = entries counted once they were booked **and** their `available_on` passed; _still settling_ =
  the rest.
- **Fee parts.** Each payment stores the rate in force when it was made (percentage in basis points and fixed amount): the percentage part is `fee − min(fixed, fee)`, the fixed part
  `min(fixed, fee)`. Payments from before rates were stored are reported as "untracked".

**Export.** Every report has `format=csv` (the button "Download CSV" uses the same filters): `text/csv`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`,
long form (`section,period,key,metric,unit,value`: one row per figure), amounts in major units, at most 5,000 rows (`X-CSV-Truncated: true` if more). A text cell that a spreadsheet
could read as a formula (`= + - @`, tab, CR) is prefixed with an apostrophe. The Overview keeps its client-side CSV.

**Limits and abuse protection.** `.strict()` query schemas (unknown keys, including any account id, are refused); dates must be real calendar days between 2000-01-01 and
2100-12-31; periods and comparisons are limited to 400 days; amounts are integers up to 10¹²; metric and dimension come from allow-lists (nothing from the client is ever pasted into SQL);
the time-zone name is a bound parameter that PostgreSQL has to know (otherwise UTC). Each report runs in **one read-only transaction** with a **8 s statement timeout**, is scoped by the
session's account **and** mode **and** currency, and is rate limited twice: 240/min per IP on the route and **120/min per account** (in memory, per instance) with `429 rate_limited` and
`Retry-After`. The response is validated by its schema before it is sent, so only the documented shape leaves the server.

## Privacy and white-label

- No customer e-mail, name or hash ever leaves the server: customers are counted in SQL and only three integers are returned. Refund rows carry the payment id,
  amount and date only.
- Raw failure codes are mapped to neutral reasons (`KPI_DECLINE_REASONS`, labels in `KPI_DECLINE_LABELS`); unknown codes become "other".
- Responses and the page never contain processor vocabulary; `backend/test/white-label.test.ts` and `frontend/src/test/whitelabel.test.tsx` scan them.
- The Overview's CSV download is built in the browser from the report on screen (aggregates only); the topic reports export on the server (see above). Cells are escaped against spreadsheet formula injection (`= + - @`, tab, CR).
- The topic reports return only counts and sums: no customer, no e-mail, no wallet address, no payment id.

## Queries and performance

**Topic reports** (`backend/src/modules/kpi/reports/`): `sql.ts` (fragments, filters, the zone), `window.ts` (periods and comparison), `data.ts` (the statements), `topics.ts` (one builder per
topic), `csv.ts`, `routes.ts`. Aggregation is done in the database, in the viewer's zone (`created_at::timestamptz AT TIME ZONE ?`, `date_trunc`, `EXTRACT`). The payment-based reports read
the payments of a window **once** (`paymentsScan`: `GROUPING SETS` give the series, the split by method and network, the weekday x hour distribution and the amount bands from one pass), and the
Customers report reads each window once plus each customer's first payment once (`customerScan`). Refund statements look the refunded payment up by its primary key (`LATERAL`): left to
itself the planner scanned the account's whole payment index for every refund (21 s on 100,000 payments). Index use is unchanged (`idx_payments_acct`, `idx_ledger_acct`, `idx_payouts_acct`,
`payments_pkey`); no migration was needed. `KPI_PERF=1 npx vitest run test/kpi-reports-perf.test.ts` seeds 100,000 payments and times every report (a year and a month), and checks the plan.

**Overview.** Every statement is parameterised and filtered by `account_id`, `mode`, `currency` and a `created_at` range (`idx_payments_acct`, `idx_payouts_acct`,
`idx_ledger_acct`; `EXPLAIN QUERY PLAN` shows `SEARCH`, no scans). Sums, counts, brands, reasons and customers are aggregated in SQL; the current period's payments
are read once (4 columns) and bucketed in JS because daylight saving makes SQL date functions wrong. A 5,000-payment 12-month report builds in well under 500 ms
(asserted in `backend/test/kpi.test.ts`). If ledger-heavy accounts ever make the refund/upcoming queries slow, add an index
`ledger_entries(account_id, mode, currency, type, created_at)` in a new migration.

## Insights

`modules/kpi/insights.ts` turns the report into at most six plain sentences (volume change, approval movement, best weekday, busiest three hours, leading decline
reason, refund rate, repeat customers). Deterministic, no external service, silent when the sample is too small (e.g. fewer than 10 approved payments).

## Extending

**A new topic or a new figure in a topic report:** add the field to its schema in `shared/src/kpi-reports.ts`, the statement to `reports/data.ts` (scoped with `scopeSql`, filters with
`paymentFilters`, buckets with `bucketExpr`) and the assembly to `reports/topics.ts`; the CSV follows by itself. Test it against a hand-computed fixture in `backend/test/kpi-reports.test.ts`
(fixtures in `kpi-fixture.ts`), then draw it in `frontend/src/features/kpi/reports/` with `ReportFrame`, `TrendBlock` and `BreakdownBlock`, and add a fixture to `reports.fixture.ts`.
**A new filter** is added to `filterShape` (`shared/src/kpi-reports.ts`), `paymentFilters` (`reports/sql.ts`), `filters.ts` and `FilterBar.tsx`, and to the "filters used" table above.

**The Overview:** 1. Add the field to `KpiReportSchema` (`shared/src/kpi.ts`), 2. compute it in `aggregate.ts` (pure) or `queries.ts` (SQL), wire it in `service.ts`, with a
test in `backend/test/kpi*.test.ts`, 3. add a component under `frontend/src/features/kpi/sections/` (`SectionCard` + `ChartBlock` give you the help text, the table
alternative and the empty state), 4. extend the fixtures in `kpi.fixture.ts` and the web tests. For local data: `npm run seed:kpi -w @cashew/backend -- <email>` (development
only; refuses to run in production) back-dates ~90 days of varied activity through the real services.
