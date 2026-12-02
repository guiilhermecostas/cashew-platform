import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { measureFace, smileScore, type Measurement } from './metrics';

/**
 * The face-landmark model, loaded in the browser (ADR-0037). Google's MediaPipe Face Landmarker runs as WebAssembly on the device: the camera picture is
 * never sent anywhere to be analysed, and nothing is kept: a frame goes in, a handful of numbers (`Measurement`) comes out.
 *
 * Everything it needs is served from OUR origin under `/face-assets/` (the CSP allows scripts from nowhere else; the face page alone also allows WebAssembly):
 * the loader (`vision_bundle.mjs`) and the runtime are copied from the pinned npm package at build time, the model file is committed (see
 * `public/face-assets/README.md`). The loader is imported at run time rather than bundled, so the 14 MB runtime and its script cost the rest of the app nothing.
 */
export const FACE_ASSETS = '/face-assets';

/** What the page needs from a detector: one measurement per video frame, and a way to let the model go. Tests supply their own. */
export interface FaceDetector {
  /** `null` when no face is in the frame. `nowMs` must grow from one call to the next (the model tracks the face between frames). */
  measure(video: HTMLVideoElement, nowMs: number): Measurement | null;
  close(): void;
}

type Vision = typeof import('@mediapipe/tasks-vision');

/** Loads the model. Rejects when the device cannot run it (no WebAssembly, the files cannot be fetched, the model is refused). Never partially succeeds. */
export async function loadFaceDetector(): Promise<FaceDetector> {
  if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly is not available');
  const vision = (await import(/* @vite-ignore */ `${FACE_ASSETS}/vision_bundle.mjs`)) as Vision;
  const files = await vision.FilesetResolver.forVisionTasks(`${FACE_ASSETS}/wasm`);
  const landmarker: FaceLandmarker = await vision.FaceLandmarker.createFromOptions(files, {
    // CPU: the same everywhere. (The GPU delegate is faster on some phones and fails to start on others; the check runs at about 12 frames a second, which the CPU does easily.)
    baseOptions: { modelAssetPath: `${FACE_ASSETS}/face_landmarker.task`, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: false,
  });
  return {
    measure(video, nowMs) {
      const result = landmarker.detectForVideo(video, nowMs);
      const landmarks = result.faceLandmarks[0];
      if (!landmarks) return null;
      const shapes = result.faceBlendshapes[0]?.categories ?? [];
      const score = (name: string) => shapes.find((c) => c.categoryName === name)?.score;
      return measureFace(landmarks, smileScore(score('mouthSmileLeft'), score('mouthSmileRight')));
    },
    close: () => landmarker.close(),
  };
}
