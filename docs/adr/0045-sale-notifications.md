# ADR-0045: Sale notifications on the phone

Status: accepted

## Context

Sellers asked to be told on their phone, the moment it happens, about every paid sale: "New transaction! You received $10.00!". Staff asked for the same for every seller. The app can be installed on the Home Screen
([ADR-0042](0042-installable-app.md)); on an iPhone, web push only reaches such an installed app (iOS 16.4 and later).

## Decision

- **Web Push with VAPID** (the standard every browser's push service speaks; no third party between us and the person). The request to the push service is built by the `web-push` library (encryption, VAPID signature) and sent by
  our own `fetch`: a 8 s timeout, `redirect: 'error'`, nothing from the answer is ever read or stored.
- **One option, per device.** "Notify sales" in Settings (dashboard) and Preferences (staff console). Turning it on is a tap: the browser asks its permission, the service worker (`/sw.js`) is registered and the subscription is
  sent to the server. Nothing runs before that, and signing out of a phone removes its subscription (only when this sign-in turned it on there).
- **Only paid, live sales, in every payment method.** `queueSalePush` runs inside the transaction that books the sale (`bookSucceeded`, which cards, MB WAY and Pix all go through), so a sale is announced if and only if it was
  booked, once (the primary key of `push_outbox` is the sale). A background worker sends the due ones every 5 s; a failed delivery is retried every 30 s up to five times, a sale more than an hour old is dropped, and a phone that
  accepted it is never sent it again.
- **Who hears it.** The account's people with `payments:read`, checked again at send time (so a reduced access or a removed member stops at once); staff with `payments:read` hear every seller's sales (disabled staff and staff in
  a sign-in reset hear nothing).
- **The server decides the words** (English or Brazilian Portuguese, the person's language when they turned it on) and the amount is written the way that language writes money.
- **The address of a subscription is chosen by the client and the server calls it**, so only the browsers' own push services are accepted (Firebase, Mozilla, Apple, Windows): an address anywhere else is refused when
  registering and again when sending (no SSRF). The address and keys are encrypted at rest (AAD `push:<id>`); only a SHA-256 of the address is indexed, so one device belongs to one person at a time (the last to register it).
- **Off without keys.** With no `VAPID_*` environment values the option is not offered and the API answers 503.

## Consequences

- Migration `0024_push` (two tables with Row Level Security); `web-push` is the only new dependency.
- The worker is registered at the site root and has no fetch handler: it never touches the network or a cache. It is served `no-cache`, so a fix reaches phones at their next check.
- The notification carries an amount: that is why `payments:read` is needed, and why turning it OFF is always allowed.
- Not tested on a real iPhone or Android phone in this change: the push services are faked in the tests. Try it on the devices your customers use (Settings › Send a test notification).
