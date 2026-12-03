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

/** What to open: `audioInput` / `videoInput` are the devices the person picked (`null` = the system's own). */
export interface MediaWant {
  audio: boolean;
  video: boolean;
  audioInput?: string | null;
  videoInput?: string | null;
}

/** The constraints for one device: the one picked when there is one (and only that one: `exact`), otherwise the system's. */
const withDevice = (base: MediaTrackConstraints, id: string | null | undefined): MediaTrackConstraints =>
  id ? { ...base, deviceId: { exact: id } } : base;

/** Asks for what is wanted together (one prompt); if that fails, asks for each on its own so a missing camera does not cost the microphone. */
async function openWith(want: MediaWant, api: MediaApi | null): Promise<LocalMedia> {
  const out: LocalMedia = { audio: null, video: null, problems: {} };
  if (!want.audio && !want.video) return out;
  if (!api?.getUserMedia) {
    if (want.audio) out.problems.audio = 'unsupported';
    if (want.video) out.problems.video = 'unsupported';
    return out;
  }
  const audio = withDevice(AUDIO, want.audioInput);
  const video = withDevice(VIDEO, want.videoInput);
  try {
    const s = await api.getUserMedia({ audio: want.audio ? audio : false, video: want.video ? video : false });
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
      const s = await api.getUserMedia({ audio: kind === 'audio' ? audio : false, video: kind === 'video' ? video : false });
      out[kind] = (kind === 'audio' ? s.getAudioTracks() : s.getVideoTracks())[0] ?? null;
    } catch (e) {
      out.problems[kind] = classify(e);
    }
  }
  return out;
}

/**
 * Opens the microphone and / or the camera, on the devices the person picked. A picked device that is gone (a headset that was switched off) is not a dead
 * end: that one is asked for again as the system's default, so the person is never left without a microphone because of an old choice.
 */
export async function openLocalMedia(want: MediaWant, api: MediaApi | null = defaultApi()): Promise<LocalMedia> {
  const first = await openWith(want, api);
  const retry = {
    audio: want.audio && !!want.audioInput && !first.audio && first.problems.audio === 'missing',
    video: want.video && !!want.videoInput && !first.video && first.problems.video === 'missing',
  };
  if (!retry.audio && !retry.video) return first;
  const second = await openWith({ audio: retry.audio, video: retry.video }, api);
  const problems: LocalMedia['problems'] = { ...first.problems };
  for (const kind of ['audio', 'video'] as const) {
    if (!retry[kind]) continue;
    delete problems[kind];
    if (second.problems[kind]) problems[kind] = second.problems[kind];
  }
  return { audio: first.audio ?? second.audio, video: first.video ?? second.video, problems };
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
