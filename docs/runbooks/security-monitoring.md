# Security monitoring and alerting

What to watch, where the data is, and which alert goes to whom. Nothing here needs code unless it says **(code)**. The platform already writes a hash-chained `audit_log` and redacted JSON logs (stdout, pino);
the missing piece is somebody (or something) **reading** them. See also [`incident-response.md`](incident-response.md).

## 1. Sources

| Source                   | What it holds                                                              | Where                                                                | Retention / action                                                            |
| ------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Application log (stdout) | Request line with redacted URL, client IP, request id, warnings, errors    | Render > Logs; **Log Stream** to Better Stack / Datadog / Papertrail | Render keeps only recent logs: stream them (Workspace Settings > Log Streams) |
| `audit_log` table        | Security and money events with ip / user agent / small `meta`              | Supabase SQL Editor (read as `postgres`)                             | Append-only, hash-chained: back it up, never prune                            |
| Supabase logs            | Postgres connections, auth of roles, slow queries, API (if Data API is on) | Supabase > Logs, **Reports**; Log Drains (paid)                      | Short retention on lower plans: export or drain                               |
| Render events            | Deploys, restarts, failed health checks, shell/SSH opens                   | Render > Events, Notifications                                       | E-mail/Slack notifications on                                                 |
| GitHub                   | Pushes, branch protection changes, token use, Dependabot/secret alerts     | Settings > Audit log (organisation) / Security tab                   | E-mail notifications on                                                       |
| E-mail provider          | Bounces, complaints, blocked sends, API key use                            | Provider dashboard / webhooks                                        | Alert on complaint rate and on sends you did not make                         |
| Uptime monitor           | `/readyz` status and latency                                               | UptimeRobot / Better Stack                                           | Alert by SMS to two people                                                    |

Log rules already enforced in code: no cookies, authorization, tokens, codes, bank data or full e-mail addresses; query values removed from URLs. Keep it that way when adding log lines (use `describeError`, `redactUrl`, `maskKey`).

## 2. What to alert on

Event names are the `audit_log.type` values. Thresholds are starting points: tune after two weeks of real traffic.

| #   | Alert                                       | Detection                                                                                                             | Threshold                                               | Severity        | Who             |
| --- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------- | --------------- |
| 1   | Staff sign-in failures                      | `admin.login.failed`, `admin.mfa.failed`, `admin.password.failed`, `admin.step_up.failed`                             | >= 3 in 10 min (any), or any from a non-allow-listed IP | S2              | owner           |
| 2   | Staff account created / reset / role change | `admin.staff.created`, `admin.staff.reset`                                                                            | every occurrence                                        | S1 if unplanned | owner           |
| 3   | Withdrawal activity                         | `payout.created` (live), `payout.refused`, `admin.withdrawal.started`                                                 | every live request above a limit; refusals >= 5/h       | S2              | finance + owner |
| 4   | Payout wallet change                        | `payout_account.approved`, `kyc.payout_account_added`, `kyc.payout_account_removed`                                   | every one for accounts with balance                     | S2              | reviewer        |
| 5   | Withdrawal terms / fees changed             | `admin.payout_settings.updated`                                                                                       | every occurrence                                        | S1 if unplanned | owner           |
| 6   | **Processor key or acquirer change**        | `admin.acquirer.updated`, `admin.acquirer.removed`, `admin.acquirer.verified`, `admin.acquirer.totp_failed`           | every occurrence                                        | S1              | owner           |
| 7   | Key / secret events                         | Render > Events: environment variable changed, new deploy not from `main`; GitHub: new deploy key / token             | every occurrence                                        | S1              | owner           |
| 8   | Merchant credential stuffing                | `login.failed` and `login.mfa_failed` per IP and per account                                                          | > 20 / 10 min per IP, or > 5 per account                | S2              | owner           |
| 9   | Account takeover indicators                 | `password.changed` / `mfa.disabled` / `password.reset` followed by `payout_account.*` or `payout.created` within 24 h | every match                                             | S2              | support         |
| 10  | Sensitive reads by staff                    | `admin.kyc.details_viewed`, `admin.kyc.document_viewed`                                                               | > 30 per staff per hour                                 | S2              | owner           |
| 11  | Payment anomalies                           | `payment.mismatch`, `payment.failed` ratio                                                                            | any mismatch; failure ratio > 30 % over 1 h             | S2              | finance         |
| 12  | **Audit chain broken**                      | `verifyChain()` returns `ok:false`                                                                                    | any                                                     | S1              | owner           |
| 13  | Availability                                | `/readyz` not 200; `mail` state `failing`                                                                             | 2 consecutive failures                                  | S2              | owner           |
| 14  | Error spike                                 | log level `error` / `fatal` ("unhandled error", "fatal error: exiting")                                               | > 5 / 5 min                                             | S2              | developer       |
| 15  | Rate limiting                               | HTTP 429 counts                                                                                                       | > 200 / 5 min from one IP                               | S3              | owner           |
| 16  | Dependency / CVE                            | Dependabot security alerts, `supply-chain.yml` daily audit                                                            | high or critical in production deps                     | S2              | developer       |
| 17  | Backup health                               | Supabase backup status, Render snapshot age, disk usage                                                               | missed backup; disk > 70 %                              | S2              | owner           |
| 18  | Mail abuse                                  | Provider complaint rate / send spike                                                                                  | > 0.1 % complaints; 3x normal volume                    | S2              | owner           |

## 3. Queries (Supabase SQL Editor, read-only)

`ts` is an ISO text timestamp, so string comparison works.

```sql
-- 1/8: failed sign-ins per IP in the last hour
SELECT type, ip, count(*) AS n FROM audit_log
WHERE type IN ('login.failed','login.mfa_failed','admin.login.failed','admin.mfa.failed','admin.password.failed')
  AND ts > to_char((now() - interval '1 hour') AT TIME ZONE 'utc','YYYY-MM-DD"T"HH24:MI:SS"Z"')
GROUP BY 1,2 HAVING count(*) >= 5 ORDER BY n DESC;

-- 3/6/5: money and configuration events in the last 24 h
SELECT ts, type, account_id, user_id, ip FROM audit_log
WHERE type IN ('payout.created','payout.refused','admin.withdrawal.started','admin.payout_settings.updated','admin.acquirer.updated','admin.acquirer.removed','admin.staff.created','admin.staff.reset')
  AND ts > to_char((now() - interval '24 hours') AT TIME ZONE 'utc','YYYY-MM-DD"T"HH24:MI:SS"Z"')
ORDER BY id DESC;

-- 9: password / 2FA change followed by a wallet change or a withdrawal for the same user within a day
SELECT a.user_id, a.type AS first, b.type AS then, b.ts
FROM audit_log a JOIN audit_log b ON b.user_id = a.user_id AND b.id > a.id AND b.ts < to_char((a.ts::timestamptz + interval '24 hours') AT TIME ZONE 'utc','YYYY-MM-DD"T"HH24:MI:SS"Z"')
WHERE a.type IN ('password.changed','password.reset','mfa.disabled') AND (b.type LIKE 'payout%' OR b.type LIKE 'kyc.payout_account%');
```

## 4. Scheduling the audit chain check **(code)**

`AuditService.verifyChain()` exists and is covered by tests, but **nothing runs it in production**, and it reads the entire table into memory (`SELECT * FROM audit_log ORDER BY id`), which will not scale.
Recommended implementation:

1. Verify **incrementally** in keyset batches (`WHERE id > $last ORDER BY id LIMIT 5000`), remembering the last verified `(id, hash)` in a small `audit_checkpoints` table (migration + grants), so a run costs only the new rows. Re-verify the full chain weekly.
2. Run it from a **Render Cron Job** (`type: cron`, schedule `*/15 * * * *`, same `DATABASE_URL`, command `node backend/dist/verify-audit.js`) - a cron job does not mount the web disk and does not need it. A new tsup entry point builds the script.
3. On failure: exit non-zero (Render marks the run failed and e-mails you) **and** call an alert webhook (Better Stack / Slack incoming webhook URL kept in a secret) with only the broken row id.
4. **Anchor the head hash outside the database**: once a day e-mail or log the current `(id, hash)` to a separate system (an append-only log stream, a GitHub issue, a private bucket with object lock). A database administrator who can recompute the whole chain would otherwise go unnoticed;
   the external head makes any rewrite of past rows detectable.
5. Until this exists: run the check by hand weekly and after every incident (incident-response.md section 5).

## 5. Error tracking without personal data

If you add Sentry / similar: send only `describeError(err)` output (name, code, shortened message, stack paths), the request id, route pattern and status; **never** request bodies, headers, cookies, query strings, e-mail addresses or ids of people.
Set `sendDefaultPii: false`, scrub with `beforeSend`, disable session replay and breadcrumbs of console/network, choose the EU region, sign a DPA, and keep the retention short (30 days).

## 6. On-call basics

Two people receive S1/S2 alerts (SMS or push, not only e-mail). Keep this list in the password manager: who, phone, backup. Review alerts weekly (are thresholds too loud?) and run a tabletop exercise
of one playbook per quarter.

## 7. CVE and dependency watch

Dependabot security updates on, Dependabot version updates weekly, the `supply-chain.yml` daily audit, GitHub Security advisories e-mails, the Node.js security release announcements (nodejs.org/en/blog/vulnerability),
the Render and Supabase status/security pages. A **Node patch release** needs `NODE_VERSION` in `render.yaml` (and the Dockerfile `ARG`) bumped: it is pinned, so it never updates by itself.
