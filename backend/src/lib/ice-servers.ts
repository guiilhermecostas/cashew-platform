import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { MeetIceServerDto } from '@cashew/shared';

/**
 * The servers a browser uses to find a way to the other person in a meeting (ADR-0038).
 *  - STUN only tells a browser its own public address. It carries no media. The default is Cloudflare's public STUN server; MEET_STUN_URLS replaces it.
 *  - TURN relays the media when two browsers cannot reach each other (strict firewalls, some mobile networks). It is optional and ONLY ever yours: nothing
 *    is relayed through a server nobody configured. Two ways to have one: Cloudflare's TURN service (the server asks Cloudflare for short-lived credentials
 *    at every join; `cloudflare` below), or your own coturn (credentials made here from a shared secret). Coturn credentials are short-lived (the "REST API" scheme of coturn: the user name is the expiry time and the
 *    member's id, the password an HMAC of it under a secret only the server and the TURN server know), so a copy of them stops working by itself.
 */
export const DEFAULT_STUN = ['stun:stun.cloudflare.com:3478'] as const;
/** How long the credentials of one call stay valid: the longest a staff session lives. */
export const TURN_CREDENTIAL_SECONDS = 8 * 3600;

const HOST = '[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?';
const STUN_URL = new RegExp(`^stuns?:${HOST}(?::(\\d{1,5}))?$`);
const TURN_URL = new RegExp(`^turns?:${HOST}(?::(\\d{1,5}))?(?:\\?transport=(?:udp|tcp))?$`);
const portOk = (m: RegExpExecArray) => m[1] === undefined || (Number(m[1]) >= 1 && Number(m[1]) <= 65535);

/** A comma-separated list of `stun:` / `turn:` addresses -> the list, or the reason it is refused. Nothing else (no `http:`, no paths) is accepted. */
export function parseIceUrls(raw: string | undefined, kind: 'stun' | 'turn'): string[] | { problem: string } {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length > 6) return { problem: 'at most 6 addresses' };
  const re = kind === 'stun' ? STUN_URL : TURN_URL;
  for (const u of list) {
    const m = re.exec(u);
    if (!m || !portOk(m))
      return {
        problem:
          kind === 'stun'
            ? 'use stun:host:port (or stuns:), separated by commas'
            : 'use turn:host:port or turns:host:port, optionally ?transport=udp|tcp',
      };
  }
  return list;
}

export interface MeetIceConfig {
  stun: string[];
  /** Both or neither. */
  turn: { urls: string[]; secret: string } | null;
  /** Cloudflare's TURN service: the id of the TURN key and its API token. Not together with `turn`. */
  cloudflare: { keyId: string; apiToken: string } | null;
}

/** The ONE host the platform talks to for Cloudflare TURN credentials: a constant, never read from settings or a request. */
export const CLOUDFLARE_TURN_BASE = 'https://rtc.live.cloudflare.com';
export const CLOUDFLARE_KEY_ID = /^[a-f0-9]{32}$/;
const CLOUDFLARE_TIMEOUT_MS = 4_000;
const CLOUDFLARE_MAX_BYTES = 16 * 1024;

const CloudflareAnswer = z.object({
  iceServers: z
    .array(
      z.object({
        urls: z.union([z.string(), z.array(z.string())]),
        username: z.string().min(1).max(512).optional(),
        credential: z.string().min(1).max(512).optional(),
      }),
    )
    .min(1)
    .max(4),
});

/** Every address in an answer must be a plain `stun:` / `turn:` one: what a third party sends is never handed to a browser as it is. */
const plainIceUrl = (u: string) => STUN_URL.test(u) || TURN_URL.test(u);

/**
 * Credentials for one call from Cloudflare's TURN service: `POST /v1/turn/keys/<id>/credentials/generate-ice-servers`. They expire with the staff session
 * (`TURN_CREDENTIAL_SECONDS`). Returns null for ANY problem (unreachable, refused, slow, an answer that is not what was expected): the call then uses the
 * STUN servers alone, which is how it worked before a relay existed. The answer is capped, validated and checked address by address; neither the API token
 * nor Cloudflare's own message is ever logged or returned.
 */
export async function cloudflareIceServers(
  cf: NonNullable<MeetIceConfig['cloudflare']>,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Promise<MeetIceServerDto[] | null> {
  try {
    const res = await fetchImpl(`${CLOUDFLARE_TURN_BASE}/v1/turn/keys/${cf.keyId}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cf.apiToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ttl: TURN_CREDENTIAL_SECONDS }),
      redirect: 'error', // a redirect would carry the token somewhere else
      signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > CLOUDFLARE_MAX_BYTES) return null;
    const parsed = CloudflareAnswer.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    const out: MeetIceServerDto[] = [];
    for (const s of parsed.data.iceServers) {
      const urls = typeof s.urls === 'string' ? [s.urls] : s.urls;
      if (urls.length === 0 || urls.length > 8 || !urls.every(plainIceUrl)) return null;
      const relay = urls.some((u) => TURN_URL.test(u));
      if (relay && (!s.username || !s.credential)) return null; // a relay without credentials is useless
      out.push({ urls, ...(s.username && s.credential ? { username: s.username, credential: s.credential } : {}) });
    }
    return out;
  } catch {
    return null;
  }
}

/** What a browser gets when it joins: Cloudflare's servers when configured and reachable, otherwise the STUN servers (and the coturn relay if there is one). */
export async function buildIceServers(
  cfg: MeetIceConfig,
  staffId: string,
  opts: { now?: number; fetchImpl?: typeof fetch; onFallback?: () => void } = {},
): Promise<MeetIceServerDto[]> {
  if (cfg.cloudflare) {
    const relayed = await cloudflareIceServers(cfg.cloudflare, opts.fetchImpl);
    if (relayed) return relayed;
    opts.onFallback?.();
  }
  return iceServersFor(cfg, staffId, opts.now);
}

export function iceServersFor(cfg: MeetIceConfig, staffId: string, now = Date.now()): MeetIceServerDto[] {
  const out: MeetIceServerDto[] = [];
  if (cfg.stun.length) out.push({ urls: cfg.stun });
  if (cfg.turn) {
    // The part after the first colon is only a label for the relay's logs: plain characters keep it unambiguous.
    const username = `${Math.floor(now / 1000) + TURN_CREDENTIAL_SECONDS}:${staffId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    out.push({ urls: cfg.turn.urls, username, credential: createHmac('sha1', cfg.turn.secret).update(username).digest('base64') });
  }
  return out;
}
