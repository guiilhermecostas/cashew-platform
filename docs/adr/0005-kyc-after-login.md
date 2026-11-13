# ADR-0005 — Minimal sign-up; KYC inside the authenticated app

**Status:** Accepted — sign-up flow refined by [ADR-0009](0009-email-code-signup.md) (e-mail proven with a code before the account exists)

**Context.** Asking for identity documents before the user has seen the product kills conversion; but regulated activity (live payments,
payouts) must be gated by KYC.

**Decision.** Sign-up collects only first/last name, email, phone and a password (+ terms). The user is signed in immediately (email
verification is required later, before submitting KYC). Identity verification is a resumable 4-step wizard inside the app; live mode,
live API keys and live payouts are locked server-side until `kyc_status = approved`. Test (sandbox) mode is available immediately.

**Consequences.** (+) low-friction onboarding, clear unlock moment. (−) sign-up reveals whether an email is registered (immediate
sign-in makes a neutral response impossible) — mitigated with per-IP rate limits, lockout and optional CAPTCHA before production.
Review/approval tooling is a separate back-office concern.
