import { isIP } from 'node:net';

/**
 * The identity a rate limiter counts a client under (AUDIT-HTTP-01). IPv4 addresses are used as they are. An IPv6 address is collapsed to its /64:
 * a single subscriber (home, office, a VPS) normally owns a whole /64, i.e. 2^64 addresses, so counting the full address would give one attacker an
 * unlimited supply of fresh "clients" and no per-address limit would ever bite. IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is the IPv4 address it wraps.
 * Anything that is not an IP (never happens behind the trusted proxy) is kept verbatim.
 */
export function clientKey(ip: string | undefined | null): string {
  const raw = (ip ?? '').trim().toLowerCase();
  const kind = isIP(raw);
  if (kind === 4) return raw;
  if (kind !== 6) return raw || 'unknown';
  const g = expandV6(raw);
  if (!g) return raw;
  // ::ffff:a.b.c.d
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(':')}::/64`;
}

/** Expands any valid IPv6 text form into its 8 groups (null when it is not one). */
function expandV6(ip: string): number[] | null {
  let s = ip.split('%')[0]!; // a zone id (fe80::1%eth0) is not part of the address
  const tail = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/); // embedded dotted quad
  if (tail) {
    const o = tail.slice(1, 5).map(Number);
    s = s.slice(0, s.length - tail[0].length) + ((o[0]! << 8) | o[1]!).toString(16) + ':' + ((o[2]! << 8) | o[3]!).toString(16);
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
