# ADR-0002 — Opaque server-side sessions instead of JWTs

**Status:** Accepted

**Context.** This is a first-party browser app handling money. JWTs in `localStorage` are exposed to XSS; self-contained JWTs cannot be
revoked instantly; refresh-token rotation adds complexity without benefit for a single first-party client.

**Decision.** 256-bit random session token in an `HttpOnly; SameSite=Strict; Secure` cookie. Only `sha256(token)` is stored. Idle (30 min)
and absolute (12 h) expiry, rotation on login/password/MFA change, instant revocation. CSRF handled with Origin allow-listing plus a
synchroniser token. API keys (for machine clients) are a separate mechanism with their own hash-only storage.

**Consequences.** (+) no token in JS-reachable storage, revocable, simple mental model. (−) a DB read per request (cheap; cached by the
engine) and sticky same-origin deployment; a mobile/third-party client later would use API keys or OAuth, not this cookie.
