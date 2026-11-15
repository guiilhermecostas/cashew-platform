# Security policy

## Reporting a vulnerability

Please **do not** open a public issue. Send the report to **support@cajusub.com.br** (the address in [`/.well-known/security.txt`](https://cashew-boke.onrender.com/.well-known/security.txt); the owner can set `SECURITY_CONTACT` to a dedicated security mailbox) or use GitHub's **private vulnerability reporting** (Security tab of the repository) with:

- a description and the impact,
- steps to reproduce / proof of concept,
- affected version or commit.

We acknowledge reports within **2 business days**, give a first assessment within **5**, and aim to fix critical issues within **14 days**.
We will credit reporters who wish it. Please give us reasonable time to remediate before disclosure and avoid accessing other users'
data, degrading the service, or social-engineering our staff.

**Safe harbour.** Research done in good faith within this policy (no data of other people, no service degradation, no social engineering, no physical attacks)
will not be pursued legally, and we will work with you to understand and fix the issue.

> The address `security@cash.ew` that earlier versions of this file named is **not deliverable** (`.ew` is not a real top-level domain); do not use it.

## Scope

In scope: authentication/session handling, authorisation (IDOR, privilege escalation), injection, CSRF/XSS, file-upload handling,
cryptographic weaknesses, information disclosure, ledger/payout integrity.
Out of scope: missing best-practice headers on non-production hosts, rate limits on unauthenticated static assets, social engineering,
DoS by volumetric traffic.

## Supported versions

Only the latest `main` is supported while the project is pre-1.0.

The design and known gaps are documented in [`docs/security.md`](docs/security.md).
