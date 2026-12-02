import { loadFaceDetector, type FaceDetector } from './detector';

/**
 * Where the page gets its detector. One place, so the tests can hand the page a scripted detector (a jsdom test has no camera and no WebAssembly model) without
 * the page knowing: `overrideFaceDetector(fn)` replaces it, `overrideFaceDetector(null)` puts the real one back. Not used by the app itself.
 */
let loader: () => Promise<FaceDetector> = loadFaceDetector;
export const faceDetectorLoader = (): Promise<FaceDetector> => loader();
export const overrideFaceDetector = (fn: (() => Promise<FaceDetector>) | null): void => {
  loader = fn ?? loadFaceDetector;
};
