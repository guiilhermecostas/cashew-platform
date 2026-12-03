/**
 * The devices of the meeting page: which microphones, speakers and cameras there are, which ones the person picked, and playing a sound on a chosen speaker.
 * Nothing here leaves the browser. The choice is kept in this browser only (the ids of three devices, nothing else), and an id that no longer exists is simply
 * not found (a headset that was unplugged): the call then goes on with the system's default.
 */
export interface DeviceInfo {
  id: string;
  /** Empty until the person has allowed the microphone or the camera once (browsers hide the names before that). */
  label: string;
}
export interface DeviceList {
  audioInputs: DeviceInfo[];
  audioOutputs: DeviceInfo[];
  videoInputs: DeviceInfo[];
}
export const NO_DEVICES: DeviceList = { audioInputs: [], audioOutputs: [], videoInputs: [] };

/** What the person picked; `null` = whatever the system uses. */
export interface DeviceChoice {
  audioInput: string | null;
  audioOutput: string | null;
  videoInput: string | null;
}
export const NO_CHOICE: DeviceChoice = { audioInput: null, audioOutput: null, videoInput: null };

const STORAGE_KEY = 'cashew.meet.devices';
const MAX_ID = 256;
const validId = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= MAX_ID ? v : null);

export interface DeviceStore {
  load(): DeviceChoice;
  save(c: DeviceChoice): void;
}
/** The choice, kept in this browser. A blocked or full storage, or something unexpected in it, is never an error: the person just starts from the defaults. */
export const localDeviceStore = (storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): DeviceStore => ({
  load() {
    try {
      const raw = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null') as Record<string, unknown> | null;
      return { audioInput: validId(raw?.audioInput), audioOutput: validId(raw?.audioOutput), videoInput: validId(raw?.videoInput) };
    } catch {
      return NO_CHOICE;
    }
  },
  save(c) {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(c));
    } catch {
      /* the choice is not kept; the call is not affected */
    }
  },
});
function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked by the browser's settings
  }
}

interface DevicesApi {
  enumerateDevices?: () => Promise<MediaDeviceInfo[]>;
}
const defaultApi = (): DevicesApi | null => (typeof navigator !== 'undefined' && navigator.mediaDevices ? navigator.mediaDevices : null);

/** Every device the browser shows, by kind. The virtual "communications" entry some systems add is left out (it is the default one twice). */
export async function listDevices(api: DevicesApi | null = defaultApi()): Promise<DeviceList> {
  if (!api?.enumerateDevices) return NO_DEVICES;
  let all: MediaDeviceInfo[];
  try {
    all = await api.enumerateDevices();
  } catch {
    return NO_DEVICES;
  }
  const of = (kind: MediaDeviceKind): DeviceInfo[] =>
    all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, label: d.label }));
  return { audioInputs: of('audioinput'), audioOutputs: of('audiooutput'), videoInputs: of('videoinput') };
}

type Sinkable = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };

/** Only some browsers let a page pick the speaker (Chrome, Edge); elsewhere the sound follows the system's output. */
export const canChooseOutput = (): boolean =>
  typeof HTMLMediaElement !== 'undefined' && typeof (HTMLMediaElement.prototype as Sinkable).setSinkId === 'function';

/** Sends what an element plays to the chosen speaker (`null` = the system's). Answers whether it worked; a refusal never stops the call. */
export async function applyOutput(el: HTMLMediaElement | null, id: string | null): Promise<boolean> {
  const a = el as Sinkable | null;
  if (!a || typeof a.setSinkId !== 'function') return false;
  try {
    await a.setSinkId(id ?? '');
    return true;
  } catch {
    return false;
  }
}

/** A short, soft tone on the chosen speaker, so the person can tell which one it is. Answers whether it could be played. */
export async function playTestTone(sinkId: string | null): Promise<boolean> {
  const Ctx =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctx) return false;
  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctx();
    const out = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 440;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.7);
    osc.connect(gain).connect(out);
    const el = new Audio();
    el.srcObject = out.stream;
    await applyOutput(el, sinkId);
    osc.start();
    osc.stop(ctx.currentTime + 0.75);
    await el.play();
    const done = ctx;
    window.setTimeout(() => void done.close().catch(() => undefined), 1000);
    return true;
  } catch {
    void ctx?.close().catch(() => undefined);
    return false;
  }
}
