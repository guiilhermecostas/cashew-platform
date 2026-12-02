# ADR-0037 — The face recording is judged while it is made: five movements, measured on the device

**Status:** Accepted

**Context.** ADR-0031 records a short video and a person watches it. The page only followed a timer (left, right, smile, four seconds each): a person who sat still, or turned away,
produced the same upload as one who did everything asked, and the server could not tell. We want the recording to be sent only after the person has really looked to one side and to
the other, up, down, and smiled.

**Decision.**

- **Five movements, in order:** one side, the OTHER side, up, down, smile (`FACE_STEPS` = `side_a`, `side_b`, `up`, `down`, `smile`). A neutral pose (looking straight, steady, for 1 s) comes first and is
  the zero every movement is measured from.
- **Measured in the browser, frame by frame.** Google's MediaPipe Face Landmarker runs as WebAssembly on the device (CPU, about 12 frames a second). Each frame becomes a few numbers (`check/metrics.ts`): the nose's
  offset across the face (turn), its position down the face (up/down), and the mouth-corner score (smile). Head turns are ratios of the face's own width and height, so they do not depend on distance. The camera
  picture is never sent anywhere to be analysed and nothing but the final video and those numbers leave the device.
- **A pure state machine decides (`check/movementCheck.ts`).** A movement counts when its gain reaches `FACE_CHECK.minGain[step]` and holds for `FACE_CHECK.holdMs` (300 ms): one frame never counts. Each movement has
  10 s; a movement not seen in time, or a face that cannot be read, **throws the recording away** (nothing is sent) and the person tries again with the camera still on. The report keeps the WEAKEST gain of each hold.
- **The two sides are checked as opposites, not as "left" and "right".** Which way is which depends on how the camera hands over the picture (mirrored or not), and a real face could not be tried on the machine that
  built this. So `side_b` must be a turn to the side opposite to `side_a`, and `down` the opposite of `up`; the page's words ("one side", "the other side") say exactly that.
- **The server checks the evidence it is given** (`FaceMetaSchema`, version 2, in the `x-face-meta` header): five steps in order, each `gain` at or above its minimum and below an implausible maximum, windows that
  are ascending, held at least 300 ms, no longer than the page waits, the first one after the neutral pose; an old page (no measurements) or a missing/weak movement is `400`. **This is a plausibility check on figures
  the page reports, not proof**: someone who controls the browser can forge them. What stops that is what already did: the link goes only to the account's own e-mail, it lasts 5 minutes and one use, and **a person
  still watches the video** (ADR-0031). The check keeps honest people honest and gives the reviewer the timings; it is not a certified biometric liveness test.
- **No fallback that skips the check.** If the model cannot load (no WebAssembly, no connection to fetch 18 MB), the page says so and records nothing; staff can cancel a re-verification hold (ADR-0036) or ask for a new e-mail.
- **Served from our origin.** The loader and runtime (`@mediapipe/tasks-vision`, pinned, Apache-2.0) are copied from `node_modules` at build time (`frontend/scripts/copy-face-assets.mjs`); the model file
  (`face_landmarker.task`, 3.7 MB) is committed with its SHA-256 and source (`frontend/public/face-assets/README.md`), pinned by a test. They live under `/face-assets/`; the loader is imported at run time, so the 14 MB
  runtime costs the rest of the app nothing. The CSP of `/face` alone adds `'wasm-unsafe-eval'` (nothing else is relaxed; no `eval`, no other host). The model is fetched while the person reads the notice.
- **Recordings made before are still readable.** `FaceMetaStoredSchema` accepts both versions on read (staff see three buttons for an old recording, five for a new one); nothing new is stored in the old shape.
  `FaceSession` now carries `purpose` (`kyc` | `recheck`) so the last screen says the right thing, and `stepTimeoutSeconds` replaces `stepSeconds`.

**Consequences.** A recording is sent only after the five movements were seen on the device. The thresholds (`FACE_CHECK`) were chosen from the geometry of the face and tested on scripted data; they must be tried on
real people and phones, and are tuned in ONE place (bump `FACE_CHECK.version` when they change). Tests: `frontend/src/features/face/check/*.test.ts` (metrics, the state machine, the metadata, the pinned model),
`face.test.tsx` (the page with a scripted model), `backend/test/face-verification.test.ts` (the evidence the server refuses), `backend/test/face-page-security.test.ts` (the CSP).

**Addendum (the oval).** The capture page no longer explains the movements in text under the picture: an **oval is drawn over the camera** (`FaceGuide.tsx`, pure SVG, decorative) with a dimmed frame, a ring that is dashed / amber / green, a ring that fills with the movement, five dots, pulsing arrows and one caption on the picture (a `role="status"` line, so screen readers still get every instruction). So that the drawing is honest, the check and the oval are the **same shape**: the stage is exactly 3:4 and `check/geometry.ts` converts each measurement from "share of the camera frame" to "share of what the person sees" (`object-fit: cover` crops a wide picture), then `FIT` (ready to start: the face inside the oval) and `FRAMING` (what the check puts up with once under way) are measured against `OVAL`. The start button waits for `FIT`. The mail and the button say "Fazer validação facial". Not tried on real faces: the oval's size and the `FIT`/`FRAMING` margins are first guesses to be tuned with real phones, in `geometry.ts` / `metrics.ts`.
