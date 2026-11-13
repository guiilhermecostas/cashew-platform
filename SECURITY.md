# Security policy

## Reporting a vulnerability

Please **do not** open a public issue. Email **security@cash.ew** (replace with your real address before publishing) with:

- a description and the impact,
- steps to reproduce / proof of concept,
- affected version or commit.

We acknowledge reports within **2 business days**, give a first assessment within **5**, and aim to fix critical issues within **14 days**.
We will credit reporters who wish it. Please give us reasonable time to remediate before disclosure and avoid accessing other users'
data, degrading the service, or social-engineering our staff.

## Scope

In scope: authentication/session handling, authorisation (IDOR, privilege escalation), injection, CSRF/XSS, file-upload handling,
cryptographic weaknesses, information disclosure, ledger/payout integrity.
Out of scope: missing best-practice headers on non-production hosts, rate limits on unauthenticated static assets, social engineering,
DoS by volumetric traffic.

## Supported versions

Only the latest `main` is supported while the project is pre-1.0.

The design and known gaps are documented in [`docs/security.md`](docs/security.md).
