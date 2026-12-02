import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MeetJoinedSchema } from '@cashew/shared';
import { loadEnv } from '../src/config/env.js';
import { DEFAULT_STUN, iceServersFor, parseIceUrls, TURN_CREDENTIAL_SECONDS } from '../src/lib/ice-servers.js';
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
    expect(iceServersFor({ stun: [...DEFAULT_STUN], turn: null }, 'stf_x')).toEqual([{ urls: ['stun:stun.cloudflare.com:3478'] }]);
  });

  it('a relay gets short-lived credentials the relay can check: expiry and member in the name, an HMAC under the shared secret as the password', () => {
    const now = 1_800_000_000_000;
    const [stun, turn] = iceServersFor(
      { stun: ['stun:s.example.com'], turn: { urls: ['turn:r.example.com:3478'], secret: SECRET } },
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
    expect(e.meet).toEqual({ stun: [...DEFAULT_STUN], turn: null });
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
      expect(joined.iceServers[1]!.username).toMatch(new RegExp(`^\\d+:${staff.id}$`));
      expect(joined.iceServers[1]!.credential).toBeTruthy();
      expect(JSON.stringify(r.body)).not.toContain(SECRET);
    } finally {
      await t.app.close();
    }
  });
});
