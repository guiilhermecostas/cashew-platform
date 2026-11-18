import { useCallback, useEffect, useRef, useState } from 'react';
import { type FaceMeta, type FaceSessionDto } from '@cashew/shared';
import { FaceCallError, openFaceSession, uploadFaceVideo, type FaceFailure } from './api';
import { RECORDING_MS, baseMime, buildMeta, momentAt, pickRecorderMime, stepStartMs, type Moment } from './timeline';

/**
 * The state machine of the capture page, kept out of the markup:
 *
 *   loading ─► intro ─(consent + camera)─► asking ─► preview ─► recording ─► uploading ─► done
 *      │         │                           │          │           │            │
 *      ▼         ▼                           ▼          ▼           ▼            ▼
 *   invalid   expired                  camera_error  expired    expired*    upload_error ─► (retry upload | record again)
 *
 * (* the link ran out while recording: nothing is sent.) While uploading, the SERVER decides whether the link still works.
 * Nothing is kept in the browser's storage: the token, the stream and the recording live in memory and are dropped when the page closes.
 */
export type Phase =
  | 'loading'
  | 'invalid'
  | 'unavailable'
  | 'busy'
  | 'intro'
  | 'asking'
  | 'camera_error'
  | 'preview'
  | 'recording'
  | 'uploading'
  | 'upload_error'
  | 'expired'
  | 'done';

export type CameraProblem = 'denied' | 'none' | 'busy' | 'unsupported' | 'recorder' | 'interrupted';

/** In these phases the link's lifetime is watched and the page stops when it runs out. */
const WATCHED: readonly Phase[] = ['intro', 'asking', 'camera_error', 'preview', 'recording'];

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
  consent: boolean;
  setConsent: (v: boolean) => void;
  cameraProblem: CameraProblem | null;
  uploadFailure: FaceFailure | null;
  /** 0..1 while uploading. */
  progress: number;
  /** What is asked right now (recording only). */
  moment: Moment;
  /** Seconds until the link stops working (null until it is known). */
  linkSecondsLeft: number | null;
  startCamera: () => void;
  startRecording: () => void;
  cancelRecording: () => void;
  retryUpload: () => void;
  recordAgain: () => void;
  retryOpen: () => void;
}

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
  const [moment, setMoment] = useState<Moment>({ kind: 'lead', secondsLeft: 1 });
  const [linkSecondsLeft, setLinkSecondsLeft] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  const alive = useRef(true);
  const recorder = useRef<MediaRecorder | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const captured = useRef<{ blob: Blob; meta: FaceMeta } | null>(null);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setStream(null);
  }, []);

  /** Ends a recording in progress WITHOUT keeping anything (its `onstop` is told to ignore the result). */
  const abortRecorder = useCallback(() => {
    if (ticker.current) clearInterval(ticker.current);
    ticker.current = null;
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
    };
  }, [abortRecorder, stopTracks]);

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
        } else setPhase('intro');
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        const kind = e instanceof FaceCallError ? e.kind : 'server';
        setPhase(kind === 'invalid' || kind === 'rejected' ? 'invalid' : kind === 'busy' ? 'busy' : 'unavailable');
      });
    return () => ctrl.abort();
  }, [token, attempt, setPhase]);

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
        setPhase('preview');
      })
      .catch((e: unknown) => {
        if (!alive.current || phaseRef.current !== 'asking') return;
        setCameraProblem(problemFor(e));
        setPhase('camera_error');
      });
  }, [setPhase]);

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

  // ── recording ───────────────────────────────────────────────────────────────────────────────────────────────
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
    const marks: number[] = [];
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
      captured.current = { blob, meta: buildMeta(marks, stoppedAt) };
      upload();
    };

    setMoment(momentAt(0));
    setPhase('recording');
    rec.start();
    t0 = performance.now();
    ticker.current = setInterval(() => {
      const elapsed = performance.now() - t0;
      const m = momentAt(elapsed);
      if (m.kind === 'step') {
        // A step the timer skipped (a throttled background tab) is given its scheduled start so the list stays complete and in order.
        while (marks.length <= m.index) marks.push(marks.length === m.index ? elapsed : stepStartMs(marks.length));
      }
      setMoment((prev) => (sameMoment(prev, m) ? prev : m));
      if (m.kind === 'done' || elapsed >= RECORDING_MS) {
        if (ticker.current) clearInterval(ticker.current);
        ticker.current = null;
        stoppedAt = Math.min(elapsed, RECORDING_MS);
        rec.stop();
      }
    }, 100);
  }, [abortRecorder, stopTracks, upload, setPhase]);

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
    setPhase('camera_error'); // a re-entry point that startCamera accepts
    startCamera();
  }, [startCamera, setPhase]);

  return {
    phase,
    session,
    stream,
    consent,
    setConsent,
    cameraProblem,
    uploadFailure,
    progress,
    moment,
    linkSecondsLeft,
    startCamera,
    startRecording,
    cancelRecording,
    retryUpload: upload,
    recordAgain,
    retryOpen: () => setAttempt((n) => n + 1),
  };
}

const sameMoment = (a: Moment, b: Moment) =>
  a.kind === b.kind &&
  (a.kind === 'done' || ('secondsLeft' in a && 'secondsLeft' in b && a.secondsLeft === b.secondsLeft)) &&
  (a.kind !== 'step' || (b.kind === 'step' && a.index === b.index));
