import type { FastifyInstance } from 'fastify';
import type { MeetEvent } from '@cashew/shared';
import type { Client } from '../helpers.js';

/** An open event stream, read the way a browser does (`frames` fills as events arrive). Works for either door: the client brings its own cookie. */
export async function openEvents(app: FastifyInstance, base: string, c: Client, peerId: string, lastEventId?: number) {
  const res = await app.inject({
    method: 'GET',
    url: `${base}/peers/${peerId}/events`,
    headers: { cookie: c.cookie!, ...(lastEventId ? { 'last-event-id': String(lastEventId) } : {}) },
    payloadAsStream: true,
  });
  // The JSON of a frame is read freely by the tests (each asserts the exact shape it expects).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const frames: Array<{ id: number; event: MeetEvent['event']; data: any }> = [];
  let raw = '';
  let ended = false;
  const stream = res.stream();
  stream.on('data', (chunk: Buffer) => {
    raw += chunk.toString('utf8');
    for (let i = raw.indexOf('\n\n'); i >= 0; i = raw.indexOf('\n\n')) {
      const block = raw.slice(0, i);
      raw = raw.slice(i + 2);
      const id = /^id: (\d+)$/m.exec(block);
      const ev = /^event: (\w+)$/m.exec(block);
      const data = /^data: (.*)$/m.exec(block);
      if (id && ev && data) frames.push({ id: Number(id[1]), event: ev[1] as MeetEvent['event'], data: JSON.parse(data[1]!) });
    }
  });
  stream.on('end', () => (ended = true));
  const waitFor = async (pred: () => boolean, ms = 3000) => {
    const until = Date.now() + ms;
    while (!pred()) {
      if (Date.now() > until) throw new Error(`timed out; got ${JSON.stringify(frames)}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    res,
    frames,
    waitFor,
    ended: () => ended,
    closeFrom: (name: string) => frames.filter((f) => f.event === name),
    stop: () => stream.destroy(),
  };
}
