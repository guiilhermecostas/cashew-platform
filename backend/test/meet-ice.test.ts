import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { MeetJoinedSchema } from '@cashew/shared';
import { loadEnv } from '../src/config/env.js';
import {
  buildIceServers,
  CLOUDFLARE_TURN_BASE,
  cloudflareIceServers,
  DEFAULT_STUN,
  iceServersFor,
  parseIceUrls,
  TURN_CREDENTIAL_SECONDS,
  type MeetIceConfig,
} from '../src/lib/ice-servers.js';
import { makeApp } from './helpers.js';
import { staffClient } from './admin-helpers.js';

/** How the browsers of a meeting find each other: what the server accepts as an address, what it hands out, and that a relay is only ever one the owner configured. */
const SECRET = 'a-long-shared-secret-with-the-relay';

describe('the addresses', () => {
  it('accepts stun: / turn: addresses and nothing else', () => {
    expect(parseIceUrls('stun:stun.example.com:3478, stuns:stun2.example.com', 'stun')).toEqual([
      'stun:stun.example.com:3478',
      'stuns:stun2.example.com',
    ]);
    expect(parseIceUrls('turn:relay.example.com:3478?transport=udp,turns:relay.example.com:443?transport=tcp', 'turn')).toHaveLength(2);
    expect(parseIceUrls('', 'turn')).toEqual([]);
    for (const bad of [
      'http://x.example.com',
      'stun:',
      'stun:a b',
      'stun:x.example.com:99999',
      'stun:x.example.com/path',
      'javascript:alert(1)',
      'turn:x.example.com',
    ])
      expect(parseIceUrls(bad, 'stun'), bad).toHaveProperty('problem');
    for (const bad of ['stun:x.example.com', 'turn:x.example.com?transport=sctp', 'turn:x.example.com:0'])
      expect(parseIceUrls(bad, 'turn'), bad).toHaveProperty('problem');
    expect(parseIceUrls(Array.from({ length: 7 }, (_, i) => `stun:h${i}.example.com`).join(','), 'stun')).toHaveProperty('problem');
  });
});

describe('what is handed to a browser', () => {
  it('STUN alone has no credentials', () => {
    expect(iceServersFor({ stun: [...DEFAULT_STUN], turn: null, cloudflare: null }, 'stf_x')).toEqual([
      { urls: ['stun:stun.cloudflare.com:3478'] },
    ]);
  });

  it('a relay gets short-lived credentials the relay can check: expiry and member in the name, an HMAC under the shared secret as the password', () => {
    const now = 1_800_000_000_000;
    const [stun, turn] = iceServersFor(
      { stun: ['stun:s.example.com'], turn: { urls: ['turn:r.example.com:3478'], secret: SECRET }, cloudflare: null },
      'stf_abc',
      now,
    );
    expect(stun).toEqual({ urls: ['stun:s.example.com'] });
    const username = `${now / 1000 + TURN_CREDENTIAL_SECONDS}:stf_abc`;
    expect(turn).toEqual({
      urls: ['turn:r.example.com:3478'],
      username,
      credential: createHmac('sha1', SECRET).update(username).digest('base64'),
    });
    expect(JSON.stringify(turn)).not.toContain(SECRET);
    expect(TURN_CREDENTIAL_SECONDS).toBeLessThanOrEqual(8 * 3600); // never longer than a staff session
  });
});

describe('the settings', () => {
  const env = (over: Record<string, string>) => {
    try {
      return {
        ok: loadEnv({
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://u:p@localhost/db',
          ENCRYPTION_KEY: randomBytes(32).toString('base64'),
          PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
          ...over,
        } as NodeJS.ProcessEnv),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  it('defaults to public STUN and no relay', () => {
    const e = env({}).ok!;
    expect(e.meet).toEqual({ stun: [...DEFAULT_STUN], turn: null, cloudflare: null });
  });
  it('a relay needs its address AND its secret', () => {
    expect(env({ MEET_TURN_URLS: 'turn:r.example.com:3478' }).error).toContain('MEET_TURN_URLS and MEET_TURN_SECRET');
    expect(env({ MEET_TURN_SECRET: SECRET }).error).toContain('MEET_TURN_URLS and MEET_TURN_SECRET');
    expect(env({ MEET_TURN_URLS: 'turn:r.example.com:3478', MEET_TURN_SECRET: 'short' }).error).toContain('at least 16');
    expect(env({ MEET_TURN_URLS: 'http://r.example.com', MEET_TURN_SECRET: SECRET }).error).toContain('MEET_TURN_URLS');
    expect(env({ MEET_STUN_URLS: 'ftp://x' }).error).toContain('MEET_STUN_URLS');
    expect(env({ MEET_TURN_URLS: 'turn:r.example.com:3478', MEET_TURN_SECRET: SECRET }).ok!.meet.turn).toEqual({
      urls: ['turn:r.example.com:3478'],
      secret: SECRET,
    });
  });
  it('the error names the setting and never the secret', () => {
    expect(env({ MEET_TURN_URLS: 'turn:r.example.com:3478', MEET_TURN_SECRET: 'short-secret' }).error).not.toContain('short-secret');
  });
});

describe('over HTTP', () => {
  it('a join carries the relay credentials when one is configured, and never the secret', async () => {
    const t = await makeApp({
      MEET_STUN_URLS: 'stun:s.example.com:3478',
      MEET_TURN_URLS: 'turn:r.example.com:3478',
      MEET_TURN_SECRET: SECRET,
    });
    try {
      const { c, staff } = await staffClient(t, 'support');
      const room = (await c.post('/api/admin/meet/rooms', {})).body;
      const r = await c.post('/api/admin/meet/join', { code: room.code });
      const joined = MeetJoinedSchema.parse(r.body);
      expect(joined.iceServers[0]).toEqual({ urls: ['stun:s.example.com:3478'] });
      expect(joined.iceServers[1]!.username).toMatch(new RegExp(`^\\d+:s_${staff.id}$`));
      expect(joined.iceServers[1]!.credential).toBeTruthy();
      expect(JSON.stringify(r.body)).not.toContain(SECRET);
    } finally {
      await t.app.close();
    }
  });
});

/** Cloudflare's TURN service (the server asks it for credentials at every join). */
const KEY_ID = '0123456789abcdef0123456789abcdef';
const TOKEN = 'cf-api-token-0123456789abcdef0123456789abcdef';
const CF = { keyId: KEY_ID, apiToken: TOKEN };
const answer = (over: object = {}) => ({
  iceServers: [
    {
      urls: [
        'stun:stun.cloudflare.com:3478',
        'turn:turn.cloudflare.com:3478?transport=udp',
        'turn:turn.cloudflare.com:3478?transport=tcp',
        'turns:turn.cloudflare.com:5349?transport=tcp',
      ],
      username: 'user-xyz',
      credential: 'cred-xyz',
      ...over,
    },
  ],
});
const replying = (body: unknown, init: ResponseInit = {}) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, ...init }));

describe('Cloudflare TURN credentials', () => {
  it('asks the one fixed address, with the token in a header and a lifetime no longer than a staff session, and hands over what it answers', async () => {
    const f = replying(answer());
    const out = await cloudflareIceServers(CF, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${CLOUDFLARE_TURN_BASE}/v1/turn/keys/${KEY_ID}/credentials/generate-ice-servers`);
    expect(CLOUDFLARE_TURN_BASE).toBe('https://rtc.live.cloudflare.com');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(init.body as string)).toEqual({ ttl: TURN_CREDENTIAL_SECONDS });
    expect(init.redirect).toBe('error');
    expect(url).not.toContain(TOKEN);
    expect(out).toEqual([{ urls: answer().iceServers[0]!.urls, username: 'user-xyz', credential: 'cred-xyz' }]);
  });

  it('a single address string is accepted, and a STUN-only entry needs no credentials', async () => {
    const out = await cloudflareIceServers(
      CF,
      replying({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }) as unknown as typeof fetch,
    );
    expect(out).toEqual([{ urls: ['stun:stun.cloudflare.com:3478'] }]);
  });

  it('anything unexpected is "no relay", never an error and never passed on: a refusal, a bad answer, a foreign address, a relay without credentials, too big, not JSON, a network failure, a timeout', async () => {
    const cases: Array<typeof fetch> = [
      replying({ error: 'nope' }, { status: 403 }) as unknown as typeof fetch,
      replying({ iceServers: [] }) as unknown as typeof fetch,
      replying({ nothing: true }) as unknown as typeof fetch,
      replying(answer({ urls: ['https://evil.example/turn'] })) as unknown as typeof fetch,
      replying(answer({ urls: ['javascript:alert(1)'] })) as unknown as typeof fetch,
      replying(answer({ urls: ['turn:turn.cloudflare.com:3478?transport=sctp'] })) as unknown as typeof fetch,
      replying(answer({ username: undefined })) as unknown as typeof fetch,
      replying('x'.repeat(20_000)) as unknown as typeof fetch,
      replying('not json') as unknown as typeof fetch,
      vi.fn(async () => {
        throw new TypeError('network');
      }) as unknown as typeof fetch,
      vi.fn(async () => {
        throw Object.assign(new Error('t'), { name: 'TimeoutError' });
      }) as unknown as typeof fetch,
    ];
    for (const [i, f] of cases.entries()) expect(await cloudflareIceServers(CF, f), `case ${i}`).toBeNull();
  });

  const cfg = (over: Partial<MeetIceConfig> = {}): MeetIceConfig => ({
    stun: ['stun:s.example.com:3478'],
    turn: null,
    cloudflare: CF,
    ...over,
  });
  it("a join gets Cloudflare's servers when it answers, and the STUN servers (told to the log) when it does not", async () => {
    expect(await buildIceServers(cfg(), 'stf_x', { fetchImpl: replying(answer()) as unknown as typeof fetch })).toEqual([
      { urls: answer().iceServers[0]!.urls, username: 'user-xyz', credential: 'cred-xyz' },
    ]);
    const fell = vi.fn();
    const down = vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    expect(await buildIceServers(cfg(), 'stf_x', { fetchImpl: down, onFallback: fell })).toEqual([{ urls: ['stun:s.example.com:3478'] }]);
    expect(fell).toHaveBeenCalledTimes(1);
  });

  it('without Cloudflare configured nothing is asked of anybody', async () => {
    const f = vi.fn();
    expect(await buildIceServers(cfg({ cloudflare: null }), 'stf_x', { fetchImpl: f as unknown as typeof fetch })).toEqual([
      { urls: ['stun:s.example.com:3478'] },
    ]);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('Cloudflare TURN settings', () => {
  const env = (over: Record<string, string>) => {
    try {
      return {
        ok: loadEnv({
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://u:p@localhost/db',
          ENCRYPTION_KEY: randomBytes(32).toString('base64'),
          PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
          ...over,
        } as NodeJS.ProcessEnv),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  it('both values or neither; the id has its exact shape; the token is not a stub; one relay only', () => {
    expect(env({ MEET_CLOUDFLARE_TURN_KEY_ID: KEY_ID }).error).toContain('set both or neither');
    expect(env({ MEET_CLOUDFLARE_TURN_API_TOKEN: TOKEN }).error).toContain('set both or neither');
    expect(env({ MEET_CLOUDFLARE_TURN_KEY_ID: 'abc', MEET_CLOUDFLARE_TURN_API_TOKEN: TOKEN }).error).toContain('32-character');
    expect(env({ MEET_CLOUDFLARE_TURN_KEY_ID: KEY_ID, MEET_CLOUDFLARE_TURN_API_TOKEN: 'short' }).error).toContain('too short');
    expect(
      env({
        MEET_CLOUDFLARE_TURN_KEY_ID: KEY_ID,
        MEET_CLOUDFLARE_TURN_API_TOKEN: TOKEN,
        MEET_TURN_URLS: 'turn:r.example.com:3478',
        MEET_TURN_SECRET: SECRET,
      }).error,
    ).toContain('choose one relay');
    expect(env({ MEET_CLOUDFLARE_TURN_KEY_ID: KEY_ID, MEET_CLOUDFLARE_TURN_API_TOKEN: TOKEN }).ok!.meet.cloudflare).toEqual(CF);
  });
  it('the error never contains the token', () => {
    expect(env({ MEET_CLOUDFLARE_TURN_KEY_ID: 'bad', MEET_CLOUDFLARE_TURN_API_TOKEN: TOKEN }).error).not.toContain(TOKEN);
  });
});

describe('Cloudflare TURN over HTTP', () => {
  it('a join carries the credentials Cloudflare made, never the API token, and still works when Cloudflare is down', async () => {
    const t = await makeApp({ MEET_CLOUDFLARE_TURN_KEY_ID: KEY_ID, MEET_CLOUDFLARE_TURN_API_TOKEN: TOKEN });
    try {
      const { c } = await staffClient(t, 'support');
      const join = async () => {
        const room = (await c.post('/api/admin/meet/rooms', {})).body;
        return c.post('/api/admin/meet/join', { code: room.code });
      };
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(replying(answer()) as unknown as typeof fetch);
      const ok = await join();
      expect(MeetJoinedSchema.parse(ok.body).iceServers[0]).toMatchObject({ username: 'user-xyz', credential: 'cred-xyz' });
      expect(JSON.stringify(ok.body)).not.toContain(TOKEN);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockImplementation(async () => new Response('', { status: 503 }));
      const down = await join();
      expect(down.status).toBe(200);
      expect(MeetJoinedSchema.parse(down.body).iceServers).toEqual([{ urls: ['stun:stun.cloudflare.com:3478'] }]);
      spy.mockRestore();
    } finally {
      await t.app.close();
    }
  });
});
