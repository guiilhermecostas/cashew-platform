import { BlockList, isIP } from 'node:net';

/** At most this many entries: the list is read from one environment variable and checked on every staff request. */
const MAX_ENTRIES = 50;

/** A comma-separated list of IP addresses and CIDR ranges (IPv4 or IPv6) -> the normalised entries, or the problem (never echoing a value). */
export function parseIpAllowList(raw: string | undefined): { entries: string[] } | { problem: string } {
  const text = (raw ?? '').trim();
  if (!text) return { entries: [] };
  const entries = text.split(',').map((p) => p.trim());
  if (entries.length > MAX_ENTRIES) return { problem: `at most ${MAX_ENTRIES} entries` };
  for (const e of entries) {
    const [addr, prefix, extra] = e.split('/');
    const family = addr ? isIP(addr) : 0;
    const max = family === 4 ? 32 : 128;
    if (extra !== undefined || !family)
      return { problem: 'use IP addresses or CIDR ranges separated by commas (e.g. 203.0.113.7, 198.51.100.0/24)' };
    if (prefix !== undefined && !(/^\d{1,3}$/.test(prefix) && Number(prefix) <= max))
      return { problem: 'a CIDR prefix is out of range (0-32 for IPv4, 0-128 for IPv6)' };
  }
  return { entries };
}

/** The test "is this client address allowed?". An empty list allows everyone (the feature is off). IPv4-mapped IPv6 addresses count as IPv4. */
export function buildIpAllowList(entries: readonly string[]): (ip: string) => boolean {
  if (entries.length === 0) return () => true;
  const list = new BlockList();
  for (const e of entries) {
    const [addr, prefix] = e.split('/') as [string, string | undefined];
    const type = isIP(addr) === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, Number(prefix), type);
  }
  return (ip) => {
    const plain = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
    const family = isIP(plain);
    return family !== 0 && list.check(plain, family === 4 ? 'ipv4' : 'ipv6');
  };
}
