import { createHmac } from 'node:crypto';
import type { MeetIceServerDto } from '@cashew/shared';

/**
 * The servers a browser uses to find a way to the other person in a meeting (ADR-0038).
 *  - STUN only tells a browser its own public address. It carries no media. The default is Cloudflare's public STUN server; MEET_STUN_URLS replaces it.
 *  - TURN relays the media when two browsers cannot reach each other (strict firewalls, some mobile networks). It is optional and ONLY ever yours: nothing
 *    is relayed through a server nobody configured. Credentials are short-lived (the "REST API" scheme of coturn: the user name is the expiry time and the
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
}

export function iceServersFor(cfg: MeetIceConfig, staffId: string, now = Date.now()): MeetIceServerDto[] {
  const out: MeetIceServerDto[] = [];
  if (cfg.stun.length) out.push({ urls: cfg.stun });
  if (cfg.turn) {
    const username = `${Math.floor(now / 1000) + TURN_CREDENTIAL_SECONDS}:${staffId}`;
    out.push({ urls: cfg.turn.urls, username, credential: createHmac('sha1', cfg.turn.secret).update(username).digest('base64') });
  }
  return out;
}
