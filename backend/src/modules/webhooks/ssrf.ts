import { isIP } from 'node:net';
import { Resolver as DnsResolver } from 'node:dns/promises';
import { WEBHOOK_LIMITS } from '@cashew/shared';
import { AppError } from '../../lib/errors.js';

/**
 * SSRF guard for webhook URLs, used at TWO moments: when an endpoint is saved (`assertSafeWebhookUrl`, syntactic) and again right before
 * every request is sent (`resolveTarget`, which resolves the name itself, checks every address and hands back the exact IP to connect to).
 *
 * Rejects anything that is not a public https endpoint: credentials in the URL, ports other than 443/8443, internal host names, and every
 * IP in a private / loopback / link-local / CGNAT / metadata / reserved range. IPv4 tricks (decimal 2130706433, hex 0x7f.1, octal
 * 0177.0.0.1, short 127.1) are normalised by the WHATWG URL parser before we look at the host; IPv6 (including ::ffff:127.0.0.1 and
 * NAT64 / 6to4 embeddings) is expanded and range-checked here.
 *
 * A hostname can still resolve to a private address (DNS rebinding): that is why `resolveTarget` exists. The sender connects to the
 * validated IP itself and never asks DNS again, so the answer cannot change between the check and the connection.
 *
 * Development only (`policy.allowLoopback`, from WEBHOOK_ALLOW_PRIVATE_TARGETS, refused at boot in production): http:// and any port are
 * accepted for loopback hosts (localhost, 127.0.0.0/8, ::1). Nothing else is relaxed: private networks, link-local and metadata stay blocked.
 */

export interface UrlPolicy {
  allowLoopback: boolean;
}
export const STRICT_POLICY: UrlPolicy = { allowLoopback: false };
/** The development flag only counts outside production (env validation also refuses to boot with it set in production: two locks). */
export const policyFor = (env: { WEBHOOK_ALLOW_PRIVATE_TARGETS: boolean; isProd: boolean }): UrlPolicy => ({
  allowLoopback: env.WEBHOOK_ALLOW_PRIVATE_TARGETS && !env.isProd,
});

const ALLOWED_PORTS = new Set(['', ...WEBHOOK_LIMITS.allowedPorts.map(String)]);
const BLOCKED_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.lan',
  '.intranet',
  '.corp',
  '.private',
  '.test',
  '.invalid',
  '.example',
];

const v4 = (s: string): number[] => s.split('.').map(Number);
const inV4 = (o: number[], a: number, b: number, c: number, d: number, bits: number): boolean => {
  const x = ((o[0]! << 24) | (o[1]! << 16) | (o[2]! << 8) | o[3]!) >>> 0;
  const net = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (x & mask) >>> 0 === (net & mask) >>> 0;
};
const V4_BLOCKS: [number, number, number, number, number][] = [
  [0, 0, 0, 0, 8],
  [10, 0, 0, 0, 8],
  [100, 64, 0, 0, 10],
  [127, 0, 0, 0, 8],
  [169, 254, 0, 0, 16],
  [172, 16, 0, 0, 12],
  [192, 0, 0, 0, 24],
  [192, 0, 2, 0, 24],
  [192, 88, 99, 0, 24],
  [192, 168, 0, 0, 16],
  [198, 18, 0, 0, 15],
  [198, 51, 100, 0, 24],
  [203, 0, 113, 0, 24],
  [224, 0, 0, 0, 4],
  [240, 0, 0, 0, 4],
];
const blockedV4 = (ip: string): boolean => {
  const o = v4(ip);
  return V4_BLOCKS.some(([a, b, c, d, bits]) => inV4(o, a, b, c, d, bits));
};

/** Expands any valid IPv6 text form into 8 numeric groups. */
function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/); // embedded dotted quad
  if (tail) {
    const o = v4(tail[1]!);
    s = s.slice(0, -tail[1]!.length) + ((o[0]! << 8) | o[1]!).toString(16) + ':' + ((o[2]! << 8) | o[3]!).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - rest.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}
const embeddedV4 = (g: number[], i: number) => `${g[i]! >> 8}.${g[i]! & 255}.${g[i + 1]! >> 8}.${g[i + 1]! & 255}`;

function blockedV6(ip: string): boolean {
  const g = expandV6(ip);
  if (!g) return true; // unparseable → refuse
  const [a, b, c, d, e, f] = g as [number, number, number, number, number, number, number, number];
  if (g.every((x) => x === 0) || (g.slice(0, 7).every((x) => x === 0) && g[7] === 1)) return true; // :: and ::1
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) return blockedV4(embeddedV4(g, 6)); // ::ffff:a.b.c.d (IPv4-mapped)
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0) return true; // ::a.b.c.d (deprecated IPv4-compatible)
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0xffff && f === 0) return true; // ::ffff:0:a.b.c.d (SIIT / IPv4-translated, RFC 2765)
  if (a === 0x3fff && (b & 0xf000) === 0) return true; // 3fff::/20 (documentation, RFC 9637)
  if (a === 0x64 && b === 0xff9b) return blockedV4(embeddedV4(g, 6)) || c === 1; // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (a === 0x2002) return blockedV4(embeddedV4(g, 1)); // 6to4 embeds an IPv4 address
  if (a === 0x2001 && (b === 0 || b === 0xdb8)) return true; // Teredo 2001::/32, documentation 2001:db8::/32
  if (a === 0x100 && b === 0 && c === 0 && d === 0) return true; // discard-only 100::/64
  if ((a & 0xfe00) === 0xfc00) return true; // unique local fc00::/7 (also fd00:ec2::254 metadata)
  if ((a & 0xffc0) === 0xfe80 || (a & 0xffc0) === 0xfec0) return true; // link-local fe80::/10, site-local fec0::/10
  if ((a & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/** True when a literal IP (v4 or v6, no brackets) is not safe to contact. */
export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip);
  return kind === 4 ? blockedV4(ip) : kind === 6 ? blockedV6(ip) : true;
}

/** 127.0.0.0/8, ::1 and ::ffff:127.x (no brackets). Only ever used to honour the development policy. */
export function isLoopbackIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return inV4(v4(ip), 127, 0, 0, 0, 8);
  if (kind !== 6) return false;
  const g = expandV6(ip);
  if (!g) return false;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  return g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff && inV4(v4(embeddedV4(g, 6)), 127, 0, 0, 0, 8);
}
/** `localhost` or a loopback IP literal (host as in `URL.hostname`, brackets allowed). Sub-domains of localhost do not count. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost') return true;
  return isLoopbackIp(h.startsWith('[') ? h.slice(1, -1) : h);
}

const PRIVATE = 'Private or reserved addresses are not allowed';

/** Returns a reason string when the URL must be refused, otherwise null. Pure: easy to table-test. */
export function webhookUrlProblem(raw: string, policy: UrlPolicy = STRICT_POLICY): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return 'Enter a valid URL';
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const loopback = policy.allowLoopback && !!host && isLoopbackHost(host);
  if (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) return 'URL must start with https://';
  if (u.username || u.password) return 'URLs with credentials are not allowed';
  if (loopback) return null; // development only: any port
  if (!ALLOWED_PORTS.has(u.port)) return 'Only ports 443 and 8443 are allowed';
  if (!host) return 'Enter a valid URL';
  if (host.startsWith('[')) return isBlockedIp(host.slice(1, -1)) ? PRIVATE : null;
  if (isIP(host)) return isBlockedIp(host) ? PRIVATE : null;
  if (/^[\d.]+$/.test(host) || /^0x[\da-f]*(\.|$)/.test(host)) return PRIVATE; // numeric junk the parser did not normalise
  if (!host.includes('.') || host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)))
    return 'Internal host names are not allowed';
  return null;
}

/** Throws a 400 validation error (field `url`) for unsafe URLs; otherwise returns the canonical URL that will actually be requested. */
export function assertSafeWebhookUrl(raw: string, policy: UrlPolicy = STRICT_POLICY): string {
  const problem = webhookUrlProblem(raw, policy);
  if (problem) throw new AppError('validation_error', 'That URL cannot be used for webhooks.', 400, { url: problem });
  return new URL(raw.trim()).href;
}

// ── send time ─────────────────────────────────────────────────────────────────────────────────────────────────
export type TargetErrorCode = 'invalid_url' | 'blocked_address' | 'dns_failed';
export class TargetError extends Error {
  constructor(public readonly code: TargetErrorCode) {
    super(code);
  }
}
/** `scope` identifies who asked (the account that owns the endpoint): the real resolver limits how many lookups one scope may have outstanding. */
export type Resolver = (hostname: string, scope?: string) => Promise<string[]>;

/**
 * Name resolution for the sender (AUDIT-HTTP-09). It uses c-ares (`dns.promises.Resolver`) with its own timeout and retries, NOT `dns.lookup`: that one
 * runs `getaddrinfo` on libuv's small worker pool, which also hashes passwords and reads files, and a name server that never answers (anybody can point
 * their own endpoint at one) could hold those threads for as long as the system resolver waits, stalling sign-ins and uploads. c-ares does not use the pool.
 */
const DNS_TIMEOUT_MS = 3_000;
const DNS_TRIES = 2;
const system = new DnsResolver({ timeout: DNS_TIMEOUT_MS, tries: DNS_TRIES });
/** All A/AAAA records of the name (A and AAAA are asked at the same time); throws when neither answers. */
export async function resolveAddresses(
  hostname: string,
  resolver: { resolve4(h: string): Promise<string[]>; resolve6(h: string): Promise<string[]> } = system,
): Promise<string[]> {
  const [a, aaaa] = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
  const out = [...(a.status === 'fulfilled' ? a.value : []), ...(aaaa.status === 'fulfilled' ? aaaa.value : [])];
  if (out.length === 0) throw new Error('dns_failed');
  return out;
}

/** Wraps a resolver with a ceiling on lookups in flight, overall and per scope; over the ceiling a lookup fails at once (the delivery is retried later). */
export function boundedResolver(inner: Resolver, limits: { total: number; perScope: number; timeoutMs: number }): Resolver {
  let total = 0;
  const byScope = new Map<string, number>();
  return async (hostname, scope = '') => {
    const mine = byScope.get(scope) ?? 0;
    if (total >= limits.total || mine >= limits.perScope) throw new Error('dns_busy');
    total++;
    byScope.set(scope, mine + 1);
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        inner(hostname, scope),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('dns_timeout')), limits.timeoutMs);
          timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      total--;
      const left = (byScope.get(scope) ?? 1) - 1;
      if (left <= 0) byScope.delete(scope);
      else byScope.set(scope, left);
    }
  };
}
/** The real resolver: c-ares, at most 16 lookups at once and 4 per account, each bounded by a deadline. */
export const dnsResolver: Resolver = boundedResolver((hostname) => resolveAddresses(hostname), {
  total: 16,
  perScope: 4,
  timeoutMs: DNS_TIMEOUT_MS * DNS_TRIES + 1_000,
});

export interface ResolvedTarget {
  url: URL;
  /** The validated IP the sender must connect to (never a second DNS lookup). */
  address: string;
  /** Value for the Host header and the TLS server name (SNI + certificate check). */
  hostname: string;
  port: number;
  secure: boolean;
}

/**
 * Re-validates a stored URL and resolves it, immediately before a request is sent. EVERY address the name resolves to must be public
 * (one private answer rejects the whole name), and the caller then connects to the returned IP: DNS rebinding between this check and
 * the connection is impossible because there is no second lookup.
 */
export async function resolveTarget(
  raw: string,
  policy: UrlPolicy,
  resolver: Resolver = dnsResolver,
  scope?: string,
): Promise<ResolvedTarget> {
  if (webhookUrlProblem(raw, policy)) throw new TargetError('invalid_url');
  const url = new URL(raw.trim());
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  const secure = url.protocol === 'https:';
  const port = url.port ? Number(url.port) : secure ? 443 : 80;
  const bare = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
  const target = (address: string): ResolvedTarget => ({ url, address, hostname: bare, port, secure });

  if (isIP(bare)) return target(bare); // literal: already checked by webhookUrlProblem (loopback only under the development policy)
  if (policy.allowLoopback && bare === 'localhost') return target('127.0.0.1');

  let addresses: string[];
  try {
    addresses = await resolver(bare, scope);
  } catch {
    throw new TargetError('dns_failed');
  }
  if (addresses.length === 0) throw new TargetError('dns_failed');
  if (addresses.some(isBlockedIp)) throw new TargetError('blocked_address');
  return target(addresses.find((a) => isIP(a) === 4) ?? addresses[0]!);
}
