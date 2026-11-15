# ADR-0023 — Staff invitations and permissions as data

**Status:** Accepted

**Context.** Staff were created by an operator on the command line, with one of three fixed roles (`support`, `reviewer`, `admin`) hard-coded in the source. The owner wants to bring managers into the
staff console **from the console itself**: type an e-mail, choose exactly what the person may do, and send an invitation. Choosing every function must mean full access. A new member must be able to
set up their own password and authenticator without anybody else ever seeing them, and nobody may be able to hand out more access than they hold.

**Decision.**

- **Permissions are data.** `staff_users.permissions` holds the member's permission list (JSON text, migration `0014_staff_invites`; existing members are back-filled with exactly what their role
  granted, so nobody gains or loses anything). `role` stays as a **label derived from the list** (`roleFor`): `admin` = every permission, `support` / `reviewer` = exactly those presets, `custom` = anything
  else. A member labelled `admin` holds **the whole catalogue as it is when the request is served** (not a stored snapshot), so a permission added in a later release never leaves a full-access member
  short of it. The catalogue (areas, labels, descriptions, what implies what, presets) lives once, in `shared/src/staff-access.ts`, and the server, the web app and the documentation use it.
- **Dependencies are closed.** Some permissions are useless alone (approving a wallet needs to see wallets and merchants). Granting one grants what it needs (`closePermissions`); unticking one in the
  picker also unticks what needs it, and says so. The server closes every set it receives, so a hand-made request cannot create a button without a page.
- **Full access is deliberate.** Selecting every permission is full access (the label `admin`). It needs the typed word `FULL ACCESS` in addition to the authenticator code.
- **Nobody grants what they do not hold.** Inviting, changing access, resending, revoking, disabling and enabling are all limited to access **within the actor's own permissions** (`isSubset`), checked
  again inside the transaction against the live row (so a downgrade that lands meanwhile counts). The last member with full access can be neither disabled nor reduced; nobody changes their own access.
- **An invitation is a token, not an account.** Table `staff_invites` (only the application role; Row Level Security; no privilege for the Data API roles): e-mail, requested permissions, expiry,
  `token_hash`, an encrypted enrolment secret, attempt and send counters, who invited, and when it ended. The token is 256 random bits (base64url, 43 characters); **only its SHA-256 is stored**, and
  it travels in the **URL fragment** (`/admin/invite#token=…`): never in a query string, a server log or a Referer. The page moves it into memory and removes it from the address bar at once.
  One open invitation per e-mail (partial unique index). Time to live 72 hours, at most 50 open invitations, at most 5 sends per invitation, 60 seconds between sends. Resending creates a **new** token
  and invalidates the old one.
- **One answer for every unusable link.** An unknown, used, revoked, replaced or expired token all answer `400 token_invalid` with the same text, so a link cannot be probed.
- **The invitee sets up their own factors, and only then exists.** `POST /invites/start` returns the member's details and a fresh authenticator enrolment (secret generated on the server, kept
  AES-GCM encrypted with AAD `staff-invite:<id>:mfa` so a copy cannot be moved to another row). `POST /invites/accept` takes name, password and a **code from that authenticator**. The attempt is counted
  **before** the code is looked at (10 attempts, then the invitation is revoked); the account is created in **one transaction** (advisory lock shared with the other team actions, row lock on the
  invitation) that also spends the code (`mfa_last_step`), closes the invitation and writes the audit entry. The invitee is **not** signed in: they sign in normally. Nobody else ever sees the password
  or the secret; nothing about them is e-mailed (only the link).
- **Inviting and changing access are guarded like the Acquirer** ([ADR-0019](0019-acquirer-credentials.md)): a staff session, Origin and CSRF, strict body validation and a **fresh single-use
  authenticator code in the body** (the confirmation; no second step-up prompt). Resend and revoke need the step-up window. Every step is in the audit trail (`admin.staff.invited`, `…invite_resent`,
  `…invite_revoked`, `…invite_accepted`, `…permissions_changed` with before and after, `…disabled|enabled`). The inviter and every active full-access member are told when an invitation is accepted.
- **The CLI stays** (`admin:create`) for the first administrator and for recovery; it now also accepts `--permissions a,b,c` (instead of `--role`).

**Consequences.**

- Two things must be true in production: migration `0014` applied, and a working mail transport (an invitation without its e-mail is reported in the console as "could not be sent" and can be resent).
- The front end hides what a member cannot use (menu items, the start page, buttons) and shows a plain "no access" page for a typed address; the API is the authority and answers `403`.
- A permission added to the catalogue later reaches full-access members automatically; for everybody else it is granted explicitly.
- Rejected: link-with-password (a password would exist in an e-mail), signing the invitee in on acceptance (a fresh factor must be proven by a normal sign-in), a stored `admin` snapshot (silently
  stale), and a role editor (roles are only labels now; presets are shortcuts in the picker).
