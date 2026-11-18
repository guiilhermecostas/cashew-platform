# Face verification (Brazil)

Decision record: [ADR-0031](adr/0031-face-verification.md). Contract: `shared/src/face-verification.ts`.

For accounts whose KYC country is **Brazil**, after the application is submitted the person gets an **e-mail (in Portuguese)** with a link that works for **5 minutes**. It opens a page that records a short
video — look to one side, to the other, then smile — which staff watch next to the documents before approving. It is a **recording reviewed by people**; there is no automatic matching.

## The flow

1. The person submits the application (`POST /api/kyc/submit`): status `pending_review`, and the verification starts: one e-mail to the address of the person who submitted. The answer carries `face` in the KYC state
   (`required`, `status`, `emailMasked`, `sentAt`, `expiresAt`, `resendAvailableAt`). The web app shows a pop-up and polls `GET /api/kyc`.
2. The link `${APP_ORIGIN}/face#<token>` opens the capture page. It reads the token from the fragment, removes it from the address bar and calls `POST /api/face/open` (header `x-face-token`).
3. The person agrees to the notice (consent), allows the camera (video only, never the microphone) and follows the three steps. The page sends the video to `POST /api/face/video` with the step timings in `x-face-meta`.
4. Staff open the application in the console: the **Face verification** card shows the state and the video (with buttons that jump to each movement). **Approve** answers `409 face_required` until the recording exists.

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
| Staff `kyc:review`           | `GET /api/admin/verifications/:accountId`              | `face` (`AdminFaceDto`: state, masked address, times, `sends`, `video` with `steps[]`).                                                                                                                                                                                                          |
| Staff `kyc:review`           | `GET /api/admin/verifications/:accountId/face/video`   | Decrypted video, inline, `Range` (206/416), `no-store`. Audited.                                                                                                                                                                                                                                 |
| Staff `kyc:review`           | `POST /api/admin/verifications/:accountId/face/resend` | New e-mail, returns `AdminFaceDto`. No step-up; rate-limited; audited.                                                                                                                                                                                                                           |
| Staff `kyc:review` + step-up | `POST /api/admin/verifications/:accountId/approve`     | `409 face_required` ("The face verification has not been recorded yet.") for a Brazilian application without a recording.                                                                                                                                                                        |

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
