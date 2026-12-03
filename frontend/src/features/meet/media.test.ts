import { describe, expect, it, vi } from 'vitest';
import { canShareScreen, canUseDevices, classify, openLocalMedia, openScreen, type MediaApi } from './media';
import { fakeStream, track } from './meetHarness';

const err = (name: string) => Object.assign(new Error(name), { name });
const streamOf = (...t: Array<ReturnType<typeof track>>) => {
  const s = fakeStream(t) as unknown as { getAudioTracks: () => unknown[]; getVideoTracks: () => unknown[] };
  s.getAudioTracks = () => t.filter((x) => x.kind === 'audio');
  s.getVideoTracks = () => t.filter((x) => x.kind === 'video');
  return s as unknown as MediaStream;
};
const api = (impl: MediaApi['getUserMedia'], display?: MediaApi['getDisplayMedia']): MediaApi => ({
  getUserMedia: vi.fn(impl),
  ...(display ? { getDisplayMedia: vi.fn(display) } : {}),
});

describe('what went wrong', () => {
  it('every failure the browser reports becomes one plain reason', () => {
    expect(classify(err('NotAllowedError'))).toBe('denied');
    expect(classify(err('SecurityError'))).toBe('denied');
    expect(classify(err('NotFoundError'))).toBe('missing');
    expect(classify(err('OverconstrainedError'))).toBe('missing');
    expect(classify(err('NotReadableError'))).toBe('busy');
    expect(classify(err('TypeError'))).toBe('unsupported');
    expect(classify(err('Weird'))).toBe('failed');
    expect(classify(null)).toBe('failed');
  });
});

describe('the microphone and the camera', () => {
  it('asks for both in one go, with echo cancellation and a modest picture', async () => {
    const a = track('audio');
    const v = track('video');
    const media = api(async () => streamOf(a, v));
    expect(await openLocalMedia({ audio: true, video: true }, media)).toEqual({ audio: a, video: v, problems: {} });
    const asked = (media.getUserMedia as ReturnType<typeof vi.fn>).mock.calls[0]![0] as MediaStreamConstraints;
    expect(asked.audio).toMatchObject({ echoCancellation: true, noiseSuppression: true });
    expect(asked.video).toMatchObject({ frameRate: { max: 30 } });
  });

  it('asks for nothing when nothing is wanted', async () => {
    const media = api(async () => streamOf());
    expect(await openLocalMedia({ audio: false, video: false }, media)).toEqual({ audio: null, video: null, problems: {} });
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it('when both together fail, each is asked alone, so a missing camera does not cost the microphone', async () => {
    const a = track('audio');
    const media = api(async (c) => {
      if (c.audio && c.video) throw err('NotFoundError');
      if (c.video) throw err('NotFoundError');
      return streamOf(a);
    });
    expect(await openLocalMedia({ audio: true, video: true }, media)).toEqual({ audio: a, video: null, problems: { video: 'missing' } });
    expect(media.getUserMedia).toHaveBeenCalledTimes(3);
  });

  it('a single device that fails reports its own reason and nothing else', async () => {
    const media = api(async () => {
      throw err('NotAllowedError');
    });
    expect(await openLocalMedia({ audio: true, video: false }, media)).toEqual({ audio: null, video: null, problems: { audio: 'denied' } });
    expect(await openLocalMedia({ audio: false, video: true }, media)).toEqual({ audio: null, video: null, problems: { video: 'denied' } });
    expect(media.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('a browser with no devices API (an address without https) is "unsupported", for both', async () => {
    expect(await openLocalMedia({ audio: true, video: true }, null)).toEqual({
      audio: null,
      video: null,
      problems: { audio: 'unsupported', video: 'unsupported' },
    });
    expect(canUseDevices(null)).toBe(false);
    expect(canUseDevices(api(async () => streamOf()))).toBe(true);
  });
});

describe('the screen', () => {
  it('gives one video track, without sound', async () => {
    const t = track('video');
    const media = api(
      async () => streamOf(),
      async () => streamOf(t),
    );
    expect(await openScreen(media)).toBe(t);
    expect((media.getDisplayMedia as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ audio: false });
    expect(canShareScreen(media)).toBe(true);
    expect(canShareScreen(api(async () => streamOf()))).toBe(false);
  });

  it('closing the picker is not an error; any other failure is; no support at all is', async () => {
    expect(
      await openScreen(
        api(
          async () => streamOf(),
          async () => Promise.reject(err('NotAllowedError')),
        ),
      ),
    ).toBeNull();
    await expect(
      openScreen(
        api(
          async () => streamOf(),
          async () => Promise.reject(err('NotReadableError')),
        ),
      ),
    ).rejects.toThrow();
    await expect(openScreen(api(async () => streamOf()))).rejects.toThrow('unsupported');
  });
});

describe('the devices that were picked', () => {
  const asked = (m: MediaApi, n = 0) => (m.getUserMedia as ReturnType<typeof vi.fn>).mock.calls[n]![0] as MediaStreamConstraints;

  it("asks for exactly the picked microphone and camera, and for the system's when nothing was picked", async () => {
    const media = api(async () => streamOf(track('audio'), track('video')));
    await openLocalMedia({ audio: true, video: true, audioInput: 'pc-mic', videoInput: 'cam-2' }, media);
    expect(asked(media).audio).toMatchObject({ deviceId: { exact: 'pc-mic' }, echoCancellation: true });
    expect(asked(media).video).toMatchObject({ deviceId: { exact: 'cam-2' } });
    const plain = api(async () => streamOf(track('audio')));
    await openLocalMedia({ audio: true, video: false, audioInput: null }, plain);
    expect(asked(plain).audio).not.toHaveProperty('deviceId');
  });

  it("a picked microphone that is gone (a headset switched off) falls back to the system's, so there is still a microphone", async () => {
    const a = track('audio');
    const media = api(async (c) => {
      if ((c.audio as MediaTrackConstraints).deviceId) throw err('OverconstrainedError');
      return streamOf(a);
    });
    const r = await openLocalMedia({ audio: true, video: false, audioInput: 'gone' }, media);
    expect(r).toEqual({ audio: a, video: null, problems: {} });
    expect(media.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('only the device that is gone falls back: the other one, and its problem, are as they were', async () => {
    const a = track('audio');
    const media = api(async (c) => {
      if (c.video) throw err('NotAllowedError');
      return streamOf(a);
    });
    const r = await openLocalMedia({ audio: true, video: true, audioInput: 'mic', videoInput: 'cam' }, media);
    expect(r.audio).toBe(a);
    expect(r.problems).toEqual({ video: 'denied' });
  });

  it('a refusal by the person is never asked again (it would only show the prompt twice)', async () => {
    const media = api(async () => {
      throw err('NotAllowedError');
    });
    const r = await openLocalMedia({ audio: true, video: false, audioInput: 'pc-mic' }, media);
    expect(r.problems).toEqual({ audio: 'denied' });
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
  });
});
