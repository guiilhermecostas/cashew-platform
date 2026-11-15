# ADR-0021 — E-mail campaigns, consent and unsubscribe

**Status:** Accepted

**Context.** The owner wants to e-mail the users of the platform: product news and offers (marketing) and, rarely, notices every customer must receive (security, legal, an incident). Bulk e-mail is the
easiest way for the platform to lose its sender reputation, to break the law (GDPR, LGPD, CAN-SPAM: consent, a working unsubscribe, a postal address) or, if an administrator account is taken over, to send
phishing to every customer. So the feature is built around consent, rate limits and a deliberately heavy confirmation.

**Decision.**

- **Two types, chosen explicitly.** `marketing` goes **only** to users with a verified e-mail who opted in and did not opt out. `service` goes to every verified user, is labelled as a service message in the
  UI and in the e-mail footer, and needs its own typed word (`SERVICE`). Consent is `users.marketing_opt_in_at` / `marketing_opt_out_at` (the later one wins); the sign-up checkbox is optional and
  **never pre-ticked**, Settings has the same toggle, and every marketing e-mail has an unsubscribe.
- **No raw HTML, ever.** The body is plain text with a small markup (paragraphs, `**bold**`, `*italic*`, `[label](https://…)`, bullet lists, one `[[button: … | https://…]]`, `{{first_name}}`) parsed by
  `shared/src/campaign-markup.ts` into a typed tree. The server renders the e-mail from that tree with everything escaped; the staff **preview is the same tree rendered as React elements** (no iframe, no
  sanitiser to get wrong), so what is previewed is what is sent. Links must be `https://`, have a real host, no credentials, no spaces or quotes; anything else is refused with a message when saving/sending.
  Subject, name and preheader are single lines without control characters (no header injection).
- **Unsubscribe that works without signing in.** The link carries an HMAC-SHA256 of the user id under a server secret (canonical form only; constant-time compare; no expiry, because it must keep working,
  and the only thing it can do is switch that user's marketing e-mail off). The page `/unsubscribe?token=…` **changes nothing on load** (mail scanners open links): a button confirms, and the answer is the same
  for any correctly signed token whether or not the user still exists. `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` point to `POST /unsubscribe/one-click` (outside `/api`: mail
  providers send it with no cookies and no Origin; a GET never unsubscribes anyone).
- **A durable queue, at most once.** `campaigns` + `campaign_recipients` (one row per user, the unit of work). A worker (one pass per second, like the webhook dispatcher) claims rows atomically
  (`FOR UPDATE SKIP LOCKED`), so any number of instances never claim the same recipient. A row goes `queued → sending → sent | failed | skipped`. A row left in `sending` past the lease (the process died after
  claiming it) is closed as `failed (interrupted)` and **never sent again**: nobody can tell whether the message left. Rows still `queued` simply continue after a restart. Consent is checked again **at
  send time**: someone who opted out after the campaign was queued is skipped.
- **Rate limits as settings.** `marketing_settings` (one row): messages per second (default 2, max 10) and per UTC day across all campaigns (default 500, max 5000), because the SMTP provider has quotas;
  the page shows today's use. The postal address in the footer is a setting too. One individual message per recipient; no CC/BCC; recipients never see each other.
- **Privacy choice: no tracking.** No tracking pixel, no click rewriting, no open statistics. "Sent" means handed to the mail transport, which retries transient faults itself.
- **Starting a campaign is heavy on purpose.** Permission `marketing:manage` (administrators only), the step-up window **and** a fresh single-use authenticator code in the request (spent atomically with the
  state change; a wrong code counts against the sign-in lockout), the typed word **and** the exact recipient count (re-counted inside the transaction under the campaign row's lock). Tests go to the
  staff member's own address only. A campaign can be scheduled (1 minute to 30 days ahead; recipients are chosen when it starts), paused, resumed and canceled (the rest is skipped).
- **Audit without content.** `admin.campaign.created|updated|deleted|test_sent|scheduled|started|paused|resumed|canceled|completed|totp_failed|settings_updated` with ids and counts. Never an address, never the
  text. Failures are stored as a short code (`mail_rejected`, `interrupted`, `not_eligible`, `canceled`).

**Consequences.** (+) lawful by construction (opt-in, honest footer, one-click unsubscribe), safe against injection, bounded in speed and size, resumable, and expensive to abuse from a stolen admin session.
(−) the first-person limit is the provider's: on a free plan Resend only delivers to the account owner until a sending domain is verified, so campaigns need a verified domain (and SPF/DKIM) before they are
useful; recipients of a scheduled campaign are chosen at start, not at scheduling; no segments beyond status/country/ids, no A/B tests, no statistics.
