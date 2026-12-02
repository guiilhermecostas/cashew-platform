# Face check assets (ADR-0037)

The face page measures, in the browser, whether the person turns their head to one side and the other, looks up and down, and smiles. Nothing leaves the
device except the recording and a few numbers.

| File                                                       | Where it comes from                                                                                                                                                           | In git |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `face_landmarker.task`                                     | Google MediaPipe Face Landmarker (float16, v1): `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`. Apache-2.0. | yes    |
| `vision_bundle.mjs`, `wasm/vision_wasm_internal.{js,wasm}` | `@mediapipe/tasks-vision` (Apache-2.0), pinned in `frontend/package.json`, copied by `frontend/scripts/copy-face-assets.mjs` before `dev` and `build`.                        | no     |

**SHA-256 of `face_landmarker.task`:** `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`

`src/features/face/check/assets.test.ts` fails if the file changes without this line (and the test) being changed on purpose. To update the model: download the new
file, read its SHA-256 (`shasum -a 256`), change both, and run the face tests: the thresholds in `shared/src/face-verification.ts` (`FACE_CHECK`) were chosen for this model.
