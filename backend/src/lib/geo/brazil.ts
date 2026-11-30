import { GEO_IPV4_DELTAS, GEO_IPV6_PREFIXES } from './br-ranges.generated.js';
import { isPublicIp, parseIp, type ParsedIp } from './ip.js';
import { decodeIpv4, decodeIpv6 } from './ranges-build.js';

/**
 * "Is this address in Brazil?", answered on the server from a table of the address blocks the registry LACNIC lists for Brazil (see br-ranges.generated.ts and
 * docs/geo-locale.md). Nothing leaves the server: no lookup service, no cookie, no address stored. Not a precise geolocation: it is the country the registry
 * recorded for the block, which is right for almost every ordinary connection and wrong for some (a VPN, a company network registered elsewhere).
 *
 *  - `BR`      the address is in a block listed for Brazil;
 *  - `OTHER`   a public address that is not;
 *  - `UNKNOWN` not a public address at all (private, loopback, shared, reserved) or not an address: nothing can be said.
 */
export type CountryGuess = 'BR' | 'OTHER' | 'UNKNOWN';

const v4 = decodeIpv4(GEO_IPV4_DELTAS);
const v4Starts = Float64Array.from(v4, (r) => r[0]);
const v4Ends = Float64Array.from(v4, (r) => r[0] + r[1] - 1);

const v6 = GEO_IPV6_PREFIXES.map(decodeIpv6).filter((r): r is [bigint, number] => r !== null);
const v6Starts = BigUint64Array.from(v6, (r) => r[0]);
const v6Ends = BigUint64Array.from(v6, (r) => r[0] + (1n << BigInt(64 - r[1])) - 1n);

/** The index of the last start that is ≤ `value`, or -1. Both tables are sorted and their blocks do not overlap (merged for IPv4; IPv6 allocations never nest). */
function floorIndex(starts: Float64Array | BigUint64Array, value: number | bigint): number {
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] as number | bigint) <= value) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export function inBrazil(ip: ParsedIp): boolean {
  if (ip.version === 4) {
    const i = floorIndex(v4Starts, ip.value);
    return i >= 0 && ip.value <= (v4Ends[i] as number);
  }
  const high = ip.value >> 64n;
  const i = floorIndex(v6Starts, high);
  return i >= 0 && high <= (v6Ends[i] as bigint);
}

export function guessCountry(address: unknown): CountryGuess {
  const ip = parseIp(address);
  if (!ip || !isPublicIp(ip)) return 'UNKNOWN';
  return inBrazil(ip) ? 'BR' : 'OTHER';
}
