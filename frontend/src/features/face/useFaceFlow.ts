import { useCallback, useEffect, useRef, useState } from 'react';
import { type FaceCheckStep, type FaceMeta, type FaceSessionDto } from '@cashew/shared';
import { FaceCallError, openFaceSession, uploadFaceVideo, type FaceFailure } from './api';
import { toStage } from './check/geometry';
import { FIT, framingOf } from './check/metrics';
import { buildMeta } from './check/meta';
import { faceDetectorLoader } from './check/loader';
import { MovementCheck, NEUTRAL_TIMEOUT_MS, type CheckHint, type CheckState, type StepEvidence } from './check/movementCheck';
import type { FaceDetector } from './check/detector';
import { baseMime, pickRecorderMime } from './timeline';

/**
 * The state machine of the capture page, kept out of the markup (ADR-0031, ADR-0037):
 *
 *   loading ─► intro ─(consent + camera)─► asking ─► preparing ─► preview ─► recording ─► uploading ─► done
 *      │         │                           │           │           │  ▲          │            │
 *      ▼         ▼                           ▼           ▼           ▼  │          ▼            ▼
 *   invalid   expired                  camera_error  camera_error  expired  check_failed*   upload_error ─► (retry upload | record again)
 *
 * The recording is judged while it is made: a face-landmark model runs on the device and a `MovementCheck` decides whether the person really looked to one
 * side, to the other, up, down and smiled. Only a recording whose five movements were SEEN is sent; one where a movement was missed (`check_failed`) is thrown
 * away and the person starts again. (* the link running out while recording sends nothing either.) While uploading, the SERVER decides whether the link still works.
 * Nothing is kept in the browser's storage: the token, the stream and the recording live in memory and are dropped when the page closes.
 */
export type Phase =
  | 'loading'
  | 'invalid'
  | 'unavailable'
  | 'busy'
  | 'intro'
  | 'asking'
  | 'preparing'
  | 'camera_error'
  | 'preview'
  | 'recording'
  | 'check_failed'
  | 'uploading'
  | 'upload_error'
  | 'expired'
  | 'done';

export type CameraProblem = 'denied' | 'none' | 'busy' | 'unsupported' | 'recorder' | 'interrupted' | 'check';

/** In these phases the link's lifetime is watched and the page stops when it runs out. */
const WATCHED: readonly Phase[] = ['intro', 'asking', 'preparing', 'camera_error', 'preview', 'recording', 'check_failed'];

/** How often the picture is read: about 12 times a second while recording, about 4 while the person is only getting ready. */
const CHECK_EVERY_MS = 80;
const PREVIEW_EVERY_MS = 250;
/** A little video after the last movement was seen, so the recording does not end on it. */
const TAIL_MS = 400;

const VIDEO_BITS_PER_SECOND = 1_000_000;

export const browserCanRecord = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

const problemFor = (e: unknown): CameraProblem => {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'none';
  return 'busy'; // NotReadableError (another app has the camera), AbortError, anything unexpected
};

export interface FaceFlow {
  phase: Phase;
  session: FaceSessionDto | null;
  stream: MediaStream | null;
  /** Hand this to the <video> that shows the camera: the check reads its frames. */
  videoRef: (el: HTMLVideoElement | null) => void;
  consent: boolean;
  setConsent: (v: boolean) => void;
  cameraProblem: CameraProblem | null;
  uploadFailure: FaceFailure | null;
  /** 0..1 while uploading. */
  progress: number;
  /** What the movement check says right now (recording only). */
  check: CheckState;
  /** While getting ready: is the face where the check can read it? (`null` until the first look.) */
  readiness: CheckHint | 'ready' | null;
  /** The movement that was not seen, when the recording was thrown away (`null` = the neutral pose could not be read). */
  missed: { step: FaceCheckStep | null } | null;
  /** Seconds until the link stops working (null until it is known). */
  linkSecondsLeft: number | null;
  startCamera: () => void;
  startRecording: () => void;
  cancelRecording: () => void;
  retryUpload: () => void;
  recordAgain: () => void;
  retryOpen: () => void;
}

const FRESH_CHECK: CheckState = { phase: 'neutral', hint: null, secondsLeft: Math.ceil(NEUTRAL_TIMEOUT_MS / 1000) };

export function useFaceFlow(token: string | null): FaceFlow {
  const [phase, setPhaseState] = useState<Phase>(token ? 'loading' : 'invalid');
  const phaseRef = useRef<Phase>(phase);
  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);

  const [session, setSession] = useState<FaceSessionDto | null>(null);
  const sessionRef = useRef<FaceSessionDto | null>(null);
  const offsetMs = useRef(0);
  const [consent, setConsent] = useState(false);
  const consentRef = useRef(false);
  consentRef.current = consent;
  const [stream, setStream] = useState<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraProblem, setCameraProblem] = useState<CameraProblem | null>(null);
  const [uploadFailure, setUploadFailure] = useState<FaceFailure | null>(null);
  const [progress, setProgress] = useState(0);
  const [check, setCheck] = useState<CheckState>(FRESH_CHECK);
  const [readiness, setReadiness] = useState<CheckHint | 'ready' | null>(null);
  const [missed, setMissed] = useState<{ step: FaceCheckStep | null } | null>(null);
  const [linkSecondsLeft, setLinkSecondsLeft] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  const alive = useRef(true);
  const recorder = useRef<MediaRecorder | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const tail = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captured = useRef<{ blob: Blob; meta: FaceMeta } | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const videoRef = useCallback((el: HTMLVideoElement | null) => {
    video.current = el;
  }, []);
  const detector = useRef<FaceDetector | null>(null);
  const detectorLoad = useRef<Promise<FaceDetector> | null>(null);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setStream(null);
  }, []);

  /** Ends a recording in progress WITHOUT keeping anything (its `onstop` is told to ignore the result). */
  const abortRecorder = useCallback(() => {
    if (ticker.current) clearInterval(ticker.current);
    ticker.current = null;
    if (tail.current) clearTimeout(tail.current);
    tail.current = null;
    const rec = recorder.current;
    recorder.current = null;
    if (!rec) return;
    rec.ondataavailable = null;
    rec.onerror = null;
    rec.onstop = null; // whatever it recorded is thrown away
    try {
      if (rec.state !== 'inactive') rec.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abortRecorder();
      stopTracks();
      detector.current?.close();
      detector.current = null;
    };
  }, [abortRecorder, stopTracks]);

  /**
   * The model is fetched ONCE per page (about 18 MB: the runtime and the model), and as early as the link opens, while the person reads the notice. A failure is
   * forgotten, so "Try again" fetches it again; a detector that arrives after the page was closed is let go at once.
   */
  const ensureDetector = useCallback((): Promise<FaceDetector> => {
    if (detector.current) return Promise.resolve(detector.current);
    detectorLoad.current ??= faceDetectorLoader()
      .then((d) => {
        if (!alive.current) {
          d.close();
          throw new Error('page closed');
        }
        detector.current = d;
        return d;
      })
      .catch((e: unknown) => {
        detectorLoad.current = null;
        throw e;
      });
    return detectorLoad.current;
  }, []);

  /** One reading of the picture; `undefined` when the video is not producing frames yet. A model that throws is the same as one that cannot start. */
  const read = useCallback((now: number) => {
    const el = video.current;
    const d = detector.current;
    if (!d || !el || el.readyState < 2 || el.videoWidth === 0) return undefined;
    const m = d.measure(el, now);
    // What the check judges is what the person sees inside the oval, not the whole camera frame (check/geometry.ts).
    return m && toStage(m, { w: el.videoWidth, h: el.videoHeight });
  }, []);

  // ── opening the link ────────────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!token) return;
    const ctrl = new AbortController();
    setPhase('loading');
    openFaceSession(token, ctrl.signal)
      .then(({ session: s, offsetMs: off }) => {
        offsetMs.current = off;
        sessionRef.current = s;
        setSession(s);
        if (s.recorded) setPhase('done');
        else if (Date.parse(s.expiresAt) <= Date.now() + off) setPhase('invalid');
        else if (!browserCanRecord()) {
          setCameraProblem('unsupported');
          setPhase('camera_error');
        } else {
          setPhase('intro');
          void ensureDetector().catch(() => undefined); // read the notice meanwhile; a failure is reported when the camera is started
        }
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        const kind = e instanceof FaceCallError ? e.kind : 'server';
        setPhase(kind === 'invalid' || kind === 'rejected' ? 'invalid' : kind === 'busy' ? 'busy' : 'unavailable');
      });
    return () => ctrl.abort();
  }, [token, attempt, setPhase, ensureDetector]);

  // ── the link's lifetime: counted down and enforced while the person has not finished ─────────────────────────
  const watching = WATCHED.includes(phase);
  useEffect(() => {
    if (!watching || !session) return;
    const left = () => (Date.parse(session.expiresAt) - (Date.now() + offsetMs.current)) / 1000;
    const check = () => {
      const s = left();
      setLinkSecondsLeft(Math.max(0, Math.ceil(s)));
      if (s > 0) return;
      abortRecorder();
      stopTracks();
      setPhase('expired');
    };
    check();
    const id = setInterval(check, 1000);
    return () => clearInterval(id);
  }, [watching, session, abortRecorder, stopTracks, setPhase]);

  // ── camera ──────────────────────────────────────────────────────────────────────────────────────────────────
  const startCamera = useCallback(() => {
    if (!consentRef.current || !WATCHED.includes(phaseRef.current)) return;
    if (!browserCanRecord()) {
      setCameraProblem('unsupported');
      setPhase('camera_error');
      return;
    }
    setCameraProblem(null);
    setPhase('asking');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }) // never the microphone
      .then((s) => {
        // The link may have run out, or the page been closed, while the browser asked for permission.
        if (!alive.current || phaseRef.current !== 'asking') {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = s;
        setStream(s);
        setReadiness(null);
        if (detector.current) {
          setPhase('preview');
          return;
        }
        // The model is still arriving (it is large): say so, and go on when it is here. If it cannot be had, the check cannot run, and nothing is recorded.
        setPhase('preparing');
        ensureDetector().then(
          () => {
            if (alive.current && phaseRef.current === 'preparing') setPhase('preview');
          },
          () => {
            if (!alive.current || phaseRef.current !== 'preparing') return;
            stopTracks();
            setCameraProblem('check');
            setPhase('camera_error');
          },
        );
      })
      .catch((e: unknown) => {
        if (!alive.current || phaseRef.current !== 'asking') return;
        setCameraProblem(problemFor(e));
        setPhase('camera_error');
      });
  }, [setPhase, ensureDetector, stopTracks]);

  // ── upload ──────────────────────────────────────────────────────────────────────────────────────────────────
  const upload = useCallback(() => {
    const rec = captured.current;
    if (!rec || !token) return;
    setProgress(0);
    setUploadFailure(null);
    setPhase('uploading');
    uploadFaceVideo(token, rec.blob, rec.meta, (f) => alive.current && setProgress(f))
      .then(() => {
        if (!alive.current) return;
        captured.current = null; // the page keeps no copy of the video once the server has it
        detector.current?.close();
        detector.current = null;
        detectorLoad.current = null;
        setPhase('done');
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        const kind = e instanceof FaceCallError ? e.kind : 'server';
        if (kind === 'already') {
          captured.current = null;
          setPhase('done');
        } else if (kind === 'invalid') {
          captured.current = null;
          setPhase('invalid');
        } else {
          setUploadFailure(kind);
          setPhase('upload_error');
        }
      });
  }, [token, setPhase]);

  // ── getting ready: is the face where the check can read it? ─────────────────────────────────────────────────
  useEffect(() => {
    if (phase !== 'preview') return;
    const look = () => {
      try {
        const m = read(performance.now());
        if (m === undefined) return;
        if (m === null) setReadiness('no_face');
        else {
          const f = framingOf(m, FIT); // ready = the face sits inside the oval
          setReadiness(f === 'ok' ? 'ready' : f);
        }
      } catch {
        stopTracks();
        setCameraProblem('check');
        setPhase('camera_error');
      }
    };
    look();
    const id = setInterval(look, PREVIEW_EVERY_MS);
    return () => clearInterval(id);
  }, [phase, read, stopTracks, setPhase]);

  // ── recording ───────────────────────────────────────────────────────────�
  const startRecording = useCallback(() => {
    const s = streamRef.current;
    const sess = sessionRef.current;
    if (!s || !sess || phaseRef.current !== 'preview') return;
    let rec: MediaRecorder;
    try {
      const mimeType = pickRecorderMime(
        typeof MediaRecorder.isTypeSupported === 'function' ? (m) => MediaRecorder.isTypeSupported(m) : undefined,
        sess.mimeTypes,
      );
      rec = new MediaRecorder(s, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: VIDEO_BITS_PER_SECOND });
    } catch {
      setCameraProblem('unsupported');
      setPhase('camera_error');
      return;
    }
    const type = baseMime(rec.mimeType);
    if (!sess.mimeTypes.includes(type)) {
      setCameraProblem('unsupported');
      setPhase('camera_error');
      return;
    }

    const chunks: Blob[] = [];
    const movement = new MovementCheck();
    let evidence: readonly StepEvidence[] | null = null;
    let t0 = performance.now();
    let stoppedAt = 0;
    recorder.current = rec;
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    rec.onstart = () => {
      t0 = performance.now(); // the video's own zero
    };
    rec.onerror = () => {
      abortRecorder();
      stopTracks();
      setCameraProblem('recorder');
      setPhase('camera_error');
    };
    rec.onstop = () => {
      if (!alive.current) return;
      recorder.current = null;
      stopTracks(); // the camera light goes off as soon as the recording ends
      const blob = new Blob(chunks, { type });
      if (blob.size === 0) {
        setCameraProblem('recorder');
        setPhase('camera_error');
        return;
      }
      if (blob.size > sess.maxVideoBytes) {
        setUploadFailure('too_large');
        setPhase('upload_error');
        return;
      }
      // Only a recording whose movements were all SEEN gets here, and its metadata must fit the contract: anything else is not sent.
      const meta = evidence ? buildMeta(evidence, stoppedAt) : null;
      if (!meta) {
        setCameraProblem('recorder');
        setPhase('camera_error');
        return;
      }
      captured.current = { blob, meta };
      upload();
    };

    setCheck(FRESH_CHECK);
    setMissed(null);
    setPhase('recording');
    rec.start();
    t0 = performance.now();
    ticker.current = setInterval(() => {
      const now = performance.now();
      const elapsed = now - t0;
      let m;
      try {
        m = read(now);
      } catch {
        // The model failed while recording (a lost graphics context, a crash): the check cannot go on, so nothing is kept.
        abortRecorder();
        stopTracks();
        setCameraProblem('check');
        setPhase('camera_error');
        return;
      }
      const state = movement.feed(m ?? null, elapsed);
      setCheck((prev) => (sameCheck(prev, state) ? prev : state));
      if (state.phase === 'failed') {
        // A movement was not seen: the recording is thrown away (its `onstop` is told to ignore it) and the person starts again with the camera still on.
        abortRecorder();
        setMissed({ step: state.step });
        setPhase('check_failed');
      } else if (state.phase === 'passed') {
        if (ticker.current) clearInterval(ticker.current);
        ticker.current = null;
        evidence = movement.evidence();
        stoppedAt = elapsed + TAIL_MS;
        tail.current = setTimeout(() => {
          tail.current = null;
          if (rec.state !== 'inactive') rec.stop();
        }, TAIL_MS);
      }
    }, CHECK_EVERY_MS);
  }, [abortRecorder, stopTracks, upload, setPhase, read]);

  /** The person stops, or the page was hidden (the phone's browser may cut the camera): nothing is kept, the preview comes back. */
  const cancelRecording = useCallback(() => {
    if (phaseRef.current !== 'recording') return;
    abortRecorder();
    if (streamRef.current) setPhase('preview');
    else {
      setCameraProblem('interrupted');
      setPhase('camera_error');
    }
  }, [abortRecorder, setPhase]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        abortRecorder();
        stopTracks();
        setCameraProblem('interrupted');
        setPhase('camera_error');
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [phase, abortRecorder, stopTracks, setPhase]);

  const recordAgain = useCallback(() => {
    captured.current = null;
    setUploadFailure(null);
    setMissed(null);
    // A movement was missed: the camera is still on, so go straight back to getting ready. Otherwise (the video was refused) start the camera again.
    if (phaseRef.current === 'check_failed' && streamRef.current) {
      setReadiness(null);
      setPhase('preview');
      return;
    }
    setPhase('camera_error'); // a re-entry point that startCamera accepts
    startCamera();
  }, [startCamera, setPhase]);

  return {
    phase,
    session,
    stream,
    videoRef,
    consent,
    setConsent,
    cameraProblem,
    uploadFailure,
    progress,
    check,
    readiness,
    missed,
    linkSecondsLeft,
    startCamera,
    startRecording,
    cancelRecording,
    retryUpload: upload,
    recordAgain,
    retryOpen: () => setAttempt((n) => n + 1),
  };
}

/** The same thing to show (the screen does not need to redraw 12 times a second for a state that did not change). */
function sameCheck(a: CheckState, b: CheckState): boolean {
  if (a.phase !== b.phase) return false;
  if (a.phase === 'neutral' && b.phase === 'neutral') return a.hint === b.hint && a.secondsLeft === b.secondsLeft;
  if (a.phase === 'step' && b.phase === 'step')
    return (
      a.index === b.index &&
      a.hint === b.hint &&
      a.secondsLeft === b.secondsLeft &&
      Math.round(a.progress * 10) === Math.round(b.progress * 10)
    );
  return true;
}
