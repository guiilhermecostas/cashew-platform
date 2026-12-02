/**
 * The microphone, the camera and the screen (ADR-0038). Nothing here leaves the browser: it only asks the person for access and hands back tracks.
 * Every failure becomes a plain reason the page can explain, and one device failing never takes the other down (a call with no camera is still a call).
 */
export type MediaProblem = 'denied' | 'missing' | 'busy' | 'unsupported' | 'failed';
export interface LocalMedia {
  audio: MediaStreamTrack | null;
  video: MediaStreamTrack | null;
  problems: { audio?: MediaProblem; video?: MediaProblem };
}
export interface MediaApi {
  getUserMedia(c: MediaStreamConstraints): Promise<MediaStream>;
  getDisplayMedia?(c?: DisplayMediaStreamOptions): Promise<MediaStream>;
}

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
// Modest on purpose: everybody sends to everybody (ADR-0038), so a lighter picture is what keeps a call of six smooth.
const VIDEO: MediaTrackConstraints = { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 30 } };

export function classify(e: unknown): MediaProblem {
  switch ((e as { name?: string } | null)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'DevicesNotFoundError':
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
    case 'TrackStartError':
      return 'busy';
    case 'TypeError':
      return 'unsupported';
    default:
      return 'failed';
  }
}

const defaultApi = (): MediaApi | null => (typeof navigator !== 'undefined' && navigator.mediaDevices ? navigator.mediaDevices : null);

/** What the page can do at all: browsers only offer the camera on a secure address (https, or localhost). */
export const canUseDevices = (api: MediaApi | null = defaultApi()) => !!api?.getUserMedia;
export const canShareScreen = (api: MediaApi | null = defaultApi()) => !!api?.getDisplayMedia;

/** Asks for what is wanted together (one prompt); if that fails, asks for each on its own so a missing camera does not cost the microphone. */
export async function openLocalMedia(want: { audio: boolean; video: boolean }, api: MediaApi | null = defaultApi()): Promise<LocalMedia> {
  const out: LocalMedia = { audio: null, video: null, problems: {} };
  if (!want.audio && !want.video) return out;
  if (!api?.getUserMedia) {
    if (want.audio) out.problems.audio = 'unsupported';
    if (want.video) out.problems.video = 'unsupported';
    return out;
  }
  try {
    const s = await api.getUserMedia({ audio: want.audio ? AUDIO : false, video: want.video ? VIDEO : false });
    out.audio = s.getAudioTracks()[0] ?? null;
    out.video = s.getVideoTracks()[0] ?? null;
    return out;
  } catch (first) {
    if (!(want.audio && want.video)) {
      out.problems[want.audio ? 'audio' : 'video'] = classify(first);
      return out;
    }
  }
  for (const kind of ['audio', 'video'] as const) {
    try {
      const s = await api.getUserMedia({ audio: kind === 'audio' ? AUDIO : false, video: kind === 'video' ? VIDEO : false });
      out[kind] = (kind === 'audio' ? s.getAudioTracks() : s.getVideoTracks())[0] ?? null;
    } catch (e) {
      out.problems[kind] = classify(e);
    }
  }
  return out;
}

/** The screen (or a window or a tab) as one video track. Cancelling the picker is not an error: it answers `null`. */
export async function openScreen(api: MediaApi | null = defaultApi()): Promise<MediaStreamTrack | null> {
  if (!api?.getDisplayMedia) throw Object.assign(new Error('unsupported'), { name: 'TypeError' });
  try {
    const s = await api.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    return s.getVideoTracks()[0] ?? null;
  } catch (e) {
    if ((e as { name?: string })?.name === 'NotAllowedError') return null; // the person closed the picker
    throw e;
  }
}

export const stopTrack = (t: MediaStreamTrack | null | undefined) => {
  try {
    t?.stop();
  } catch {
    /* already stopped */
  }
};
