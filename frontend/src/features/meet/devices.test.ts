import { describe, expect, it, vi } from 'vitest';
import { NO_CHOICE, NO_DEVICES, applyOutput, listDevices, localDeviceStore } from './devices';

const info = (kind: MediaDeviceKind, deviceId: string, label = '') => ({ kind, deviceId, label }) as MediaDeviceInfo;
const memory = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [['cashew.meet.devices', initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
};

describe('what this browser remembers of the pick', () => {
  it('keeps the three ids and reads them back', () => {
    const m = memory();
    const store = localDeviceStore(m);
    expect(store.load()).toEqual(NO_CHOICE);
    store.save({ audioInput: 'pc-mic', audioOutput: 'headset', videoInput: null });
    expect(localDeviceStore(m).load()).toEqual({ audioInput: 'pc-mic', audioOutput: 'headset', videoInput: null });
  });

  it('anything unexpected in storage is ignored: not JSON, wrong types, or absurdly long', () => {
    expect(localDeviceStore(memory('{nope')).load()).toEqual(NO_CHOICE);
    expect(localDeviceStore(memory('null')).load()).toEqual(NO_CHOICE);
    expect(localDeviceStore(memory(JSON.stringify({ audioInput: 5, audioOutput: '', videoInput: 'x'.repeat(300) }))).load()).toEqual(
      NO_CHOICE,
    );
    expect(localDeviceStore(memory(JSON.stringify({ audioInput: 'ok', extra: 'ignored' }))).load()).toEqual({
      ...NO_CHOICE,
      audioInput: 'ok',
    });
  });

  it('blocked or full storage is never an error', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const store = localDeviceStore(broken);
    expect(store.load()).toEqual(NO_CHOICE);
    expect(() => store.save({ ...NO_CHOICE, audioInput: 'x' })).not.toThrow();
    expect(localDeviceStore(null).load()).toEqual(NO_CHOICE);
  });
});

describe('the devices there are', () => {
  it('sorts them by kind, with their names, and leaves out the duplicate "communications" entry', async () => {
    const list = await listDevices({
      enumerateDevices: async () => [
        info('audioinput', 'default', 'Default - Computer'),
        info('audioinput', 'communications', 'Communications'),
        info('audioinput', 'pc-mic', 'Computer microphone'),
        info('audiooutput', 'headset', 'Headset'),
        info('videoinput', 'cam', ''),
        info('videoinput', '', 'no id'),
      ],
    });
    expect(list.audioInputs.map((d) => d.id)).toEqual(['default', 'pc-mic']);
    expect(list.audioOutputs).toEqual([{ id: 'headset', label: 'Headset' }]);
    expect(list.videoInputs).toEqual([{ id: 'cam', label: '' }]);
  });

  it('a browser that cannot list, or fails to, answers an empty list', async () => {
    expect(await listDevices(null)).toEqual(NO_DEVICES);
    expect(await listDevices({})).toEqual(NO_DEVICES);
    expect(
      await listDevices({
        enumerateDevices: async () => {
          throw new Error('no');
        },
      }),
    ).toEqual(NO_DEVICES);
  });
});

describe('sending the sound to a speaker', () => {
  it("uses the speaker picked, the system's for none, and answers false where the browser cannot", async () => {
    const setSinkId = vi.fn(async () => undefined);
    const el = { setSinkId } as unknown as HTMLMediaElement;
    expect(await applyOutput(el, 'headset')).toBe(true);
    expect(setSinkId).toHaveBeenLastCalledWith('headset');
    expect(await applyOutput(el, null)).toBe(true);
    expect(setSinkId).toHaveBeenLastCalledWith('');
    expect(await applyOutput({} as HTMLMediaElement, 'headset')).toBe(false);
    expect(await applyOutput(null, 'headset')).toBe(false);
    const refused = { setSinkId: async () => Promise.reject(new Error('NotAllowed')) } as unknown as HTMLMediaElement;
    expect(await applyOutput(refused, 'headset')).toBe(false);
  });
});
