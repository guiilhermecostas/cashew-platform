# Architecture Decision Records

Short, dated records of significant decisions (context → decision → consequences). Add a new file per decision; never rewrite history —
supersede instead.

| #                                                      | Decision                                                                                                                                | Status                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| [0001](0001-monorepo-typescript.md)                    | Monorepo with TypeScript end-to-end                                                                                                     | Accepted                   |
| [0002](0002-server-side-sessions.md)                   | Opaque server-side sessions instead of JWTs                                                                                             | Accepted                   |
| [0003](0003-sqlite-then-postgres.md)                   | SQLite (built-in) for local/MVP, Postgres for production                                                                                | Superseded by 0013         |
| [0004](0004-money-ledger.md)                           | Money as integers + append-only ledger                                                                                                  | Accepted                   |
| [0005](0005-kyc-after-login.md)                        | Minimal sign-up; KYC inside the authenticated app                                                                                       | Accepted                   |
| [0006](0006-field-encryption.md)                       | Application-level field encryption (AES-256-GCM)                                                                                        | Accepted                   |
| [0007](0007-test-live-modes.md)                        | Test/live modes enforced server-side                                                                                                    | Accepted                   |
| [0008](0008-stripe-gateway-and-sandbox.md)             | Stripe gateway behind an interface, with a built-in sandbox                                                                             | Accepted                   |
| [0010](0010-sessions-vs-payments.md)                   | Checkout sessions are not payments: no "pending" payment                                                                                | Accepted                   |
| [0009](0009-email-code-signup.md)                      | Sign-up proves the e-mail with a 6-digit code first                                                                                     | Accepted                   |
| [0011](0011-webhook-delivery-outbox.md)                | Merchant webhooks: outbox, HMAC signature, pinned-IP egress                                                                             | Accepted                   |
| [0012](0012-payout-accounts-two-factors-and-review.md) | Payout accounts: two factors, manual review, one per currency                                                                           | Superseded in part by 0017 |
| [0013](0013-postgresql-on-supabase.md)                 | PostgreSQL on Supabase: roles, RLS deny-all, pooler, locking                                                                            | Accepted                   |
| [0014](0014-staff-console.md)                          | Staff console: separate realm, mandatory TOTP, step-up, roles                                                                           | Accepted                   |
| [0015](0015-configurable-fees.md)                      | Configurable fees: rules per merchant/method/currency/installments, frozen on each payment                                              | Accepted                   |
| [0016](0016-account-blocking.md)                       | Blocking a merchant: no payouts, no payments API, notice in the dashboard                                                               | Accepted                   |
| [0017](0017-usdt-payouts.md)                           | Withdrawals in USDT to registered wallets: fee deducted, frozen terms, staff-driven, hardened request                                   | Accepted                   |
| [0018](0018-kyc-documents-by-country.md)               | Identity documents follow each country's rules (catalogue, one choice per slot)                                                         | Accepted                   |
| [0019](0019-acquirer-credentials.md)                   | Payment provider keys in the database, managed in the console: encrypted, verified, a fresh code to change them                         | Accepted                   |
| [0020](0020-in-app-notifications.md)                   | In-app notifications: plain text, in-app links, fan-out at send time, system notices in the same transaction                            | Accepted                   |
| [0021](0021-email-campaigns.md)                        | E-mail campaigns: opt-in consent, safe markup, one-click unsubscribe, durable at-most-once queue, heavy confirmation                    | Accepted                   |
| [0022](0022-mbway.md)                                  | MB WAY: push payment behind a partner, VAT on top, webhook as trigger only, built-in test simulator                                     | Accepted                   |
| [0025](0025-http-surface-hardening.md)                 | HTTP surface hardening: client-network limits, claim before compare, Argon2 gate, per-network staff lockout, body guards, safe pipeline | Accepted                   |
