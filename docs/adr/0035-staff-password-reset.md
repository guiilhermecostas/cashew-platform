# ADR-0035 — Password reset sent from the staff console

**Status:** Accepted

**Context.** A merchant's user who cannot sign in has one way back: "Forgot your password?" on the sign-in page. When that e-mail does not arrive (a typo, a mail problem, a person who does not remember which
address they used) support has no safe tool: setting a password for them would put a secret in a staff member's hands, and sending the link by chat would too.

**Decision.**

- **One action, on one person.** `POST /api/admin/merchants/:accountId/users/:userId/password-reset` queues the SAME single-use reset link a person gets from "Forgot your password?" (30 minutes; an earlier unused
  link stops working) to the address **on file**. The console cannot choose another address.
- **Nothing is shown and nothing is changed.** The answer carries the person's id, the masked address and the lifetime, never the link. No password is set and nobody is signed out: the account is untouched until the
  person opens the link and chooses a new password (which signs out every device, as always).
- **Who.** New permission `merchants:reset_password` (administrators by default; a custom member can be given it) **and** a fresh authenticator code (step-up). 20 requests a minute per network.
- **Limits.** At most 3 e-mails per person per hour (a button that mails someone must not flood an inbox). The user must belong to the account in the path; a wrong, malformed or unknown id is the same 404. A person
  removed from the team gets `409`.
- **Audit.** `admin.user.password_reset_sent` (or `…_failed` when the mailer refuses the message) with the staff id and the person's id: no address, no token.
- **Honest about delivery.** The mailer queues the message and delivers in the background; the console says "sent to a***@example.com", which means _queued for that address_. A sender domain that is not verified at
  the e-mail provider still drops the message there (see [deployment.md](../deployment.md) step 6).

**Consequences.** Support can unblock a locked-out person without ever seeing a secret. Tests: `backend/test/admin-password-reset.test.ts` (permissions, step-up, address, link works once, nothing changed before it is
opened, replaced link, hourly limit, other-account ids, audit content, refused mail), `frontend/src/features/admin/passwordReset.test.tsx`.
