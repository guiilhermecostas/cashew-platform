# Marketing › Campaigns (e-mail)

Send e-mail to your users from `/admin` › **Marketing** › **Campaigns** (administrators only). Design and reasons: [ADR-0021](adr/0021-email-campaigns.md).

## Before the first campaign

1. **Verify a sending domain with your e-mail provider** (SPF and DKIM). On Resend's free tier the sender can only e-mail the account owner until a domain is verified; until then a campaign cannot reach
   anyone else. Set `MAIL_FROM` to an address on that domain.
2. **Set the limits** (Marketing › Sending limits): messages per second (default 2) and per day (default 500). Keep the daily number under your provider's quota. The page shows how many were sent today.
3. **Set the postal address** printed in the footer of every campaign (most countries' rules ask for one).

## The consent model

| Type                | Who receives it                                                                                      | Footer                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **Marketing**       | Users with a **verified** e-mail who **opted in** (sign-up checkbox or Settings) and did not opt out | "You chose to get product updates" + Unsubscribe |
| **Service message** | **Every verified user**, whatever their marketing choice                                             | "A service message about your account"           |

The sign-up checkbox is never pre-ticked. Use **service** only for security, legal or incident notices; using it for offers is exactly what the opt-in exists to prevent. Someone who unsubscribes after a
campaign was queued is **skipped** when their turn comes.

## Writing a campaign

Plain text with a few marks (there is no HTML):

```
Hi {{first_name}},                         a blank line starts a paragraph; {{first_name}} is the first name ("there" if unknown)

We shipped **new reports** and *faster* payouts.      **bold**  *italic*

- Reports by country                       lines starting with "- " make a list
- CSV export

Read more in the [changelog](https://cash.ew/docs).     links must be https://

[[button: See what changed | https://cash.ew/home]]     one button, alone on its line, https only
```

- The **preview** (right) renders exactly what the e-mail will contain; the footer is added automatically.
- A problem (an `http://` link, a second button, an empty message) is shown above the form and blocks sending.
- Subject: one line, up to 120 characters (60 or fewer reads in full on a phone). Name, subject and preview text cannot contain line breaks.
- **Send me a test** goes to **your own address only**, marked `[Test]`.
- The **checklist** reminds you of the basics: valid message, short subject, postal address, recipients, a test.

## Sending safely

1. Choose the audience (everyone, or status / countries / account ids) and read the **live count** of people who would receive it **now** (consent applied).
2. **Send campaign…** asks for: the word (`SEND`, or `SERVICE` for a service message), a **fresh authenticator code** (used once), and optionally a schedule. The number of recipients is confirmed too: if it
   changed since you opened the page the send is refused and tells you the new number. If your confirmation window is closed, enter a code to unlock it, then the next code for the send.
3. The campaign page shows progress (waiting / sent / skipped / failed) and lets you **pause**, **resume** or **cancel** (people not yet e-mailed are skipped).
4. Failures are recorded as short codes (`mail_rejected`, `interrupted`, `not_eligible`, `canceled`); an address never appears in a log, the audit trail or an error.

"Sent" means handed to the mail provider. **Opens and clicks are not tracked** (no pixel, no rewritten links): it is a privacy choice, and it means the page cannot report open rates.

## Unsubscribe

Every marketing e-mail has an **Unsubscribe** link and the `List-Unsubscribe` one-click headers. The link opens `/unsubscribe`, which changes nothing until the person presses the button. It works without
signing in. People can also turn updates on or off in **Settings › Profile › E-mail preferences**.

## API (staff, `/api/admin/marketing`, permission `marketing:manage`)

`GET/POST /campaigns`, `GET/PUT/DELETE /campaigns/:id` (draft only), `GET /campaigns/:id/preview` (problems + recipient count), `POST /audience-count` `{ type, audience }`,
`POST /campaigns/:id/test`, `POST /campaigns/:id/send` `{ confirmCount, confirmWord, totpCode, scheduledAt }`, `POST /campaigns/:id/pause|resume|cancel`, `GET/PUT /settings`. Everything that sends or
changes a running campaign needs the step-up window.

Public: `POST /api/marketing/unsubscribe` `{ token }` (the page), `POST /unsubscribe/one-click?token=` (mail providers), and for the signed-in user `GET/PUT /api/account/marketing`.

## What is audited

`admin.campaign.created|updated|deleted|test_sent|scheduled|started|paused|resumed|canceled|completed|totp_failed|settings_updated` and `user.marketing_unsubscribed|marketing_preference`: ids, counts and
who did it; never an address and never the text of a message.
