# Face verification (Brazil)

Decision record: [ADR-0031](adr/0031-face-verification.md). Contract: `shared/src/face-verification.ts`.

For accounts whose KYC country is **Brazil**, after the application is submitted the person gets an **e-mail (in Portuguese)** with a link that works for **5 minutes**. It opens a page that records a short
video — look to one side, to the other, then smile — which staff watch next to the documents before approving. It is a **recording reviewed by people**; there is no automatic matching.

## The flow

1. The person submits the application (`POST /api/kyc/submit`): status `pending_review`, and the verification starts: one e-mail to the address of the person who submitted. The answer carries `face` in the KYC state
   (`required`, `status`, `emailMasked`, `sentAt`, `expiresAt`, `resendAvailableAt`). The web app shows a pop-up and polls `GET /api/kyc`.
2. The link `${APP_ORIGIN}/face#<token>` opens the capture page. It reads the token from the fragment, removes it from the address bar and calls `POST /api/face/open` (header `x-face-token`).
3. The person agrees to the notice (consent) and allows the camera (video only, never the microphone). The page loads a face-landmark model (it started while the notice was read), shows whether the face is where it can be read,
   and then records while it **judges the movements** (see below): one side, the other side, up, down, smile. Only when all five were seen does it send the video to `POST /api/face/video`, with what it measured in `x-face-meta`.
4. Staff open the application in the console: the **Face verification** card shows the state and the video (with buttons that jump to each movement). **Approve** answers `409 face_required` until the recording exists.
   Staff can also **Approve without face verification** (same `kyc:review` + fresh authenticator code): the request is `{ withoutFace: true, reason }` (the reason, 3-300 characters, is required). The approval is audited
   (`admin.kyc.approved` with `faceSkipped: true` and `faceSkipReason`, an internal note never shown to the merchant) and the e-mailed link ends. Without that flag the rule above is unchanged.

## The movement check ([ADR-0037](adr/0037-face-movement-check.md))

The page decides, while the person is recorded, whether they really made every movement. A face-landmark model (MediaPipe Face Landmarker, WebAssembly, on the device) reads each frame; a pure state machine (`frontend/src/features/face/check/`)
turns the numbers into progress:

1. **Neutral**: looking straight, steady, for 1 s: the zero the movements are measured from. (Hints over the camera: "move closer", "center your face in the oval", "hold still"…)
2. **Five movements**, each ticked off when seen: one side, the **other** side, up, down, smile. A movement counts when its gain reaches `FACE_CHECK.minGain` and holds for 300 ms; each has 10 s. The two sides (and up/down) are checked as
   opposites, not as "left"/"right", because that depends on the camera.
3. **A movement not seen in time, or a face that cannot be read: the recording is thrown away, nothing is sent**, and the person tries again with the camera still on.
4. The page sends the video and `FaceMeta` v2: the five movements with the weakest gain of each hold and the times they were asked and seen. The server refuses (`400`) a recording without all five above their minimums, with timings that
   cannot belong to the check, or from a page that does not measure.

**What the person sees** ([ADR-0037](adr/0037-face-movement-check.md), addendum): an **oval of short sticks drawn over the camera** (like the ring that draws itself while a phone learns a face), instead of written steps under the picture. The sticks are dim while the face is not found, **amber** while it must move (closer, farther, to the centre), **white** when it fits; the button stays disabled until it fits. During the check the sticks **light up green round the face** as each movement is finished (a fifth of the ring each) and **stretch towards the side being made** (`check/ticks.ts`: top for up, bottom for down, both sides for a turn, a gentle swell for the smile), five dots count the movements, arrows pulse on the side to turn to (up and down point inside the oval; a curve for the smile), and ONE short line at the bottom of the picture says what to do (it is also read out to screen readers). The picture is always 3:4 and the check judges what is inside the oval (`check/geometry.ts`), so a wide laptop camera and a tall phone camera give the same result. The e-mail calls it **"Fazer validação facial"** (the button and the text; "gravar vídeo" is no longer said).

The figures are in `shared/src/face-verification.ts` (`FACE_CHECK`, `FACE_LIMITS`); change them in one place and bump `FACE_CHECK.version`. They were chosen from the geometry of the face and tested on scripted data, **not on real faces on
many phones: try it on the devices your customers use**, and loosen or tighten from what you see (the sticks that stretch show how close a movement was). The automatic check is a plausibility check on figures the page reports, not proof:
a person still watches every video, and the link works only for the account's own e-mail.

**Assets.** `/face-assets/` (served from our origin): `vision_bundle.mjs` and `wasm/vision_wasm_internal.{js,wasm}` are copied from the pinned `@mediapipe/tasks-vision` by `frontend/scripts/copy-face-assets.mjs` before `dev` and `build` (not in git);
`face_landmarker.task` is committed with its checksum (`frontend/public/face-assets/README.md`, pinned by `check/assets.test.ts`). About 18 MB the first time (`no-cache` + ETag afterwards). The CSP of `/face` adds `'wasm-unsafe-eval'`; no other page does.
If the model cannot load, the page says so and records nothing.

## States

`none` (nothing sent / not required) · `sent` · `opened` · `expired` (the link ended without a recording, or a newer one replaced it: ask for a new e-mail) · `recorded`.
In the database a row is `sent | opened | recorded | superseded`; `expired` is computed from `expires_at`.

## Endpoints

| Who                          | Endpoint                                               | Notes                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Page (token)                 | `POST /api/face/open`                                  | Header `x-face-token`. `200 FaceSessionDto`; marks the link opened. Invalid / expired / replaced: `404 face_link_invalid` (one answer for all). 60/min per network.                                                                                                                              |
| Page (token)                 | `POST /api/face/video`                                 | Raw body `video/webm` or `video/mp4` (≤ 20 MB), headers `x-face-token` and `x-face-meta` (JSON, `FaceMetaSchema`, `consent: true`). `200 { recorded: true }`; `409 face_already_recorded` the second time; `415 file_rejected` wrong magic bytes; `413`; `400` bad metadata. 20/min per network. |
| Merchant                     | `GET /api/kyc`                                         | Includes `face`.                                                                                                                                                                                                                                                                                 |
| Merchant                     | `POST /api/kyc/face/resend`                            | Permission `verification:manage`. New e-mail; the older link stops. `429` cooldown (60 s) or 5/hour; `409 face_already_recorded`; `502 face_mail_failed`. 20/hour.                                                                                                                               |
| Staff `kyc:review`           | `GET /api/admin/verifications/:accountId`              | `face` (`AdminFaceDto`: state, masked address, times, `sends`, `video` with `steps[]`: five for a recording made with the movement check, three for one made before it).                                                                                                                         |
| Staff `kyc:review`           | `GET /api/admin/verifications/:accountId/face/video`   | Decrypted video, inline, `Range` (206/416), `no-store`. Audited.                                                                                                                                                                                                                                 |
| Staff `kyc:review`           | `POST /api/admin/verifications/:accountId/face/resend` | New e-mail, returns `AdminFaceDto`. No step-up; rate-limited; audited.                                                                                                                                                                                                                           |
| Staff `kyc:review` + step-up | `POST /api/admin/verifications/:accountId/approve`     | `409 face_required` ("The face verification has not been recorded yet.") for a Brazilian application without a recording.                                                                                                                                                                        |

## Re-verification of an approved account ([ADR-0036](adr/0036-face-reverification-of-approved-accounts.md))

Staff can ask an account that is **already approved** for a new recording. From the request until the person records it (or staff cancel), **money cannot leave the account**: withdrawals, Pix withdrawals, PIX OUT, and
changes to payout accounts answer `403 face_verification_pending`; the staff desk does not start or pay a withdrawal. Receiving payments, refunds and signing in keep working.

1. Staff open the merchant page, **Face verification** › **Request face verification** (confirmation + authenticator code). The owner gets an e-mail in Portuguese ("Confirme sua identidade para liberar os saques") with the
   same kind of link (5 minutes, one use). The hold goes on in the same transaction as the link.
2. The merchant sees a notice on every page and in the withdrawal dialogs; it shows the masked address and a "send again" button (60 s cooldown, 5 an hour). `GET /api/kyc` carries `face`; the session carries `account.faceCheckPending`.
3. The person records the video on `/face`: the recording and the end of the hold are one transaction. Staff can then watch it on the merchant page (the card's player is the application's).
4. Or staff **Cancel request** (code): the hold is lifted and the live link stops working.

| Who                          | Endpoint                                            | Notes                                                                                                                                                                                                       |
| ---------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staff `kyc:review` + step-up | `POST /api/admin/merchants/:accountId/face-recheck` | `{ hold, face }`. `409 kyc_invalid_state` (not approved), `409 face_unavailable` (not Brazilian / feature off), `409 conflict` (already waiting), `502 face_mail_failed` (the hold is NOT left on). 10/min. |
| Staff `kyc:review`           | `POST …/face-recheck/resend`                        | A new e-mail while the hold is on (the older link stops working). `409 conflict` when nothing is owed. 30/min.                                                                                              |
| Staff `kyc:review` + step-up | `POST …/face-recheck/cancel`                        | Lifts the hold, ends the live link. Idempotent. 10/min.                                                                                                                                                     |
| Merchant                     | `POST /api/kyc/face/resend`                         | The same button as for the application: while the hold is on it sends the re-verification link.                                                                                                             |

Storage: `face_verifications.purpose` (`kyc` | `recheck`; one recorded row per account and purpose) and `accounts.face_hold_at / face_hold_by`. The database refuses a `recheck` row unless the account is
approved with the hold on, refuses a hold on an account that is not an approved Brazilian one, and refuses to INSERT a withdrawal for an account with the hold (`payouts_face_hold_guard`).
Audit: `admin.kyc.face_recheck_requested`, `kyc.face_recheck_completed`, `admin.kyc.face_recheck_canceled`. Tests: `backend/test/face-recheck.test.ts`.

## Configuration

`FACE_VERIFICATION=on|off` ([environment.md](environment.md)). Default `on`; `off` under `NODE_ENV=test`. There is no other setting: the e-mail uses the configured mailer (`MAIL_DRIVER`, `SMTP_*`).
Development: with `MAIL_DRIVER=console` the e-mail lands in the dev mailbox (`/api/dev/mailbox`, subject "Confirme sua identidade no Cash.ew"; the link is in its `links`). With `KYC_AUTO_APPROVE=true` the application
is approved after ~3 s without a recording (a development shortcut).

## Storage and privacy

- Table `face_verifications` (one row per e-mail): the SHA-256 of the token, the masked address (`a•••@gmail.com`), times, the consent time and privacy-policy version, the video's type and size, the step timings, a
  truncated user agent. **No token, no address in the clear.**
- The video: `UPLOAD_DIR/<accountId>/<random>.enc`, envelope-encrypted (a data key per file wrapped under the key ring, `video_dek_enc`), like the identity documents. Key rotation (`npm run crypto:reencrypt`) re-wraps the key.
- Erasure: `npm run account:anonymize` destroys the key, removes the file and blanks the row's address/timings/browser. The export (`account:export`) lists the metadata.
- Staff reading the video is audited (`admin.kyc.face_video_viewed`). Nothing in the audit trail, the logs or the error messages contains the token, the link or the address.

## Security properties (and what tests pin them)

Token in the fragment, hashed at rest, 5-minute life, single use (conditional UPDATE), uniform invalid answer, magic-byte check, size limit before the body is read, consent required, rate limits (route, cooldown, hourly),
camera allowed only on `/face`, no microphone, database guards (status machine, frozen columns, no DELETE). Tests: `backend/test/face-verification.test.ts`, `face-verification-guards.test.ts`, `face-verification-unit.test.ts`.

## Operating notes

- **Chasing**: the staff **Merchants** list shows who still owes the face verification (and the authenticator) and filters on it (`GET /api/admin/merchants?pending=face|mfa|any`); see [admin.md](admin.md). The query is in `backend/src/modules/admin/pending.ts`.
- **Applications submitted before the feature was switched on** have no verification; staff use "Send a new e-mail" in the console, then the person records.
- **Deliverability**: the message is sent by the platform's mailer; SPF/DKIM must be set up ([deployment.md](deployment.md) step 6). The SMTP transport confirms acceptance by the provider, not delivery.
- **A person who never receives it** can be sent another one (60 s apart, 5 per hour) from the pop-up / status page; staff can too.

**Opening screen.** The page opens with the logo and the words "Segurança e Facilidade" ("Security and Ease") for about 1.6 s (0.9 s with reduced motion); the session is read behind it (`FaceSplash.tsx`).
