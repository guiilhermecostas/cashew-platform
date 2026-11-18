# ADR-0031 — Face verification of Brazilian accounts (e-mailed link, guided recording, staff review)

**Status:** Accepted

**Context.** For Brazilian accounts the owner wants the KYC to include a **face verification**: after the person finishes the wizard and submits, a pop-up says an e-mail is on its way; the e-mail has
a **link that expires in 5 minutes** and opens a page that records a short video (look to one side, to the other, then smile); the staff console shows that video next to the documents. The first design sent the
link by SMS; the owner changed it to **e-mail** (no SMS provider, no phone-number handling, nothing extra to contract). The platform has a verified e-mail address for every person (confirmed at sign-up).

**Decision.**

- **It is a guided recording reviewed by people.** The page asks for left, right and smile (`FACE_STEPS`, 4 s each) and sends the timing of each step. There is **no automatic biometric matching or liveness
  detection** and no text may claim one. Staff compare the video with the documents and then approve or reject as before.
- **The application still goes to `pending_review` at submit.** For a Brazilian application the recording is a **parallel requirement**: the staff **approve** route answers `409 face_required` until the latest
  verification is `recorded` (staff can always reject). Every new submission (after a rejection) starts a new verification; the previous recording stays as history.
- **A switch, `FACE_VERIFICATION=on|off`** (default `on`; `off` when `NODE_ENV=test`). With `off`, Brazilian KYC behaves exactly as before. The e-mail goes through the platform's mailer, so it reaches people only when
  the mail provider is configured and the sender domain verified (the same dependency as every other message).
- **One row per e-mail** (`face_verifications`, migration `0019`): one link = one row = at most one recording. The link is `${APP_ORIGIN}/face#<token>`: 32 random bytes (base64url, 43 characters) **in the URL
  fragment** (the browser never sends it to a server, so it is in no access log; the page reads it, then removes it from the address bar). Only the **SHA-256** of the token is stored. The lifetime is **5 minutes from
  the send** and is checked on every call; "expired" is computed from `expires_at`, never stored. A new e-mail **supersedes** the older link.
- **Public endpoints, no session** (`/api/face/open`, `/api/face/video`): the token, in the `x-face-token` header, is the credential. Unknown, malformed, replaced and expired links get **one** answer
  (`404 face_link_invalid`) after the same work. The Origin check stays (only our own page can post) but no CSRF token is demanded (`csrf: 'origin-only'`: a dashboard session in the same browser must not break the page).
  Per-network rate limits, and the upload budgets and free-space floor of the identity documents apply.
- **The recording** (WebM or MP4, at most 20 MB, 30 s): magic bytes checked (`1A 45 DF A3` / `ftyp` at offset 4) and compared with the declared type, **consent must be true** in the metadata, timings validated; then
  **envelope-encrypted** like the identity documents (`sealFile`: a data key per file, wrapped under the key ring, `video_dek_enc`) and written under `UPLOAD_DIR/<account>/`. It succeeds **once** per link (a second
  upload is `409`, decided by a conditional UPDATE, so concurrent uploads cannot both win). The microphone is never requested; `Permissions-Policy` allows `camera=(self)` **only on `/face`**.
- **Limits:** a new e-mail at most every **60 s** and **5 per hour** per application. The e-mail goes to **the person who submitted** (`users.email`), also when someone else on the team or staff ask for the next one.
  Merchant button: `POST /api/kyc/face/resend` (`verification:manage`). Staff: `POST /api/admin/verifications/:accountId/face/resend` (`kyc:review`, no step-up, rate-limited, audited) — also the way to start it for an
  application submitted before the feature was switched on.
- **Staff see it** in the verification detail (`face`: state, masked address, times, number of e-mails, and the step timings so the reviewer can jump to each movement) and watch the video at
  `GET /api/admin/verifications/:accountId/face/video`: decrypted, **inline**, with **`Range`** support (Safari needs it), `cache-control: no-store`, `nosniff`. Opening it is audited (`admin.kyc.face_video_viewed`, once per viewing).
- **The database enforces the integrity** (migration `0019`): the status machine (`sent → opened → recorded`, any live row → `superseded`, `recorded → superseded` on a new submission, nothing leaves `superseded`) in a trigger;
  identity columns and the recording are frozen; only Brazilian accounts under review can get a verification; one live link and one recording per account (partial unique indexes); checks on shapes; Row Level Security; `cashew_app`
  has `SELECT, INSERT, UPDATE` and **no DELETE**; nothing for `anon` / `authenticated` / `service_role` / PUBLIC.
- **Data protection (LGPD: a face image is sensitive personal data).** The page shows a notice and needs an explicit consent before the camera starts; the consent time and the privacy-policy version are stored; the Privacy
  Policy says what is collected, why, who sees it and for how long. The recording follows the identity documents' path: kept while the application is reviewed and the account exists, **erased with the account**
  (`account:anonymize` destroys the wrapped data key and removes the file; the row stays as history without the file, the timings, the browser and the masked address), re-wrapped by `crypto:reencrypt`, and protected
  from the orphan-file sweep. The data-subject export lists the metadata (not the video).
- **Audited with ids only** (never the token, the address or the link): `kyc.face_link_sent`, `kyc.face_link_failed`, `kyc.face_link_opened`, `kyc.face_recorded`, `admin.kyc.face_link_sent`, `admin.kyc.face_link_failed`,
  `admin.kyc.face_video_viewed`.
- **A failed send never undoes the submission.** If the mailer rejects the message the new link is ended at once, the failure is logged (category only) and audited, and the merchant or staff can send again.

**Out of scope (for now).** Automatic face matching or liveness, other countries, SMS or WhatsApp delivery, deleting recordings of accounts that never come back (no retention clock beyond the account's life), delivery
receipts (the SMTP transport reports acceptance by the provider, not arrival in the inbox).

**Consequences.**

- Production needs migration `0019` applied before the deploy (a new table; nothing else changes). `FACE_VERIFICATION` defaults to `on`: set `off` to deploy without the feature.
- Brazilian applications **already waiting for review** have no verification: staff cannot approve them until they send the e-mail (the "Send a new e-mail" button of the console) and the person records.
- Delivery depends on the e-mail provider (SPF/DKIM). Expect a person to open the message on their phone: the link works on desktop browsers with a camera too.
