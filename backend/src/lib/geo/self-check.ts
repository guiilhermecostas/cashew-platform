import { parseIp } from './ip.js';
import { decodeIpv6, type BuiltRanges } from './ranges-build.js';

/**
 * Known addresses the new table must classify correctly before it is written (the script uses it; tests do not need it). Addresses of well-known operators that
 * are NOT in Brazil must not match, and an address of the registry of Brazilian domains (NIC.br, 200.160.0.0/20) must. Returns the list of what is wrong.
 */
const SHOULD_BE_BR = ['200.160.2.3', '200.160.0.1'];
const SHOULD_NOT_BE_BR = ['8.8.8.8', '1.1.1.1', '9.9.9.9', '208.67.222.222'];

export function guessCountrySample(built: BuiltRanges): string[] {
  const problems: string[] = [];
  const hit = (text: string) => {
    const ip = parseIp(text);
    if (!ip || ip.version !== 4) return false;
    return built.ipv4.some(([start, count]) => ip.value >= start && ip.value < start + count);
  };
  for (const a of SHOULD_BE_BR) if (!hit(a)) problems.push(`${a} should be in Brazil`);
  for (const a of SHOULD_NOT_BE_BR) if (hit(a)) problems.push(`${a} should not be in Brazil`);
  if (
    !built.ipv6.every(
      ([value, length]) =>
        decodeIpv6(
          `${value
            .toString(16)
            .padStart(16, '0')
            .slice(0, Math.ceil(length / 4))}/${length}`,
        ) !== null,
    )
  )
    problems.push('an IPv6 prefix does not survive encoding');
  return problems;
}
