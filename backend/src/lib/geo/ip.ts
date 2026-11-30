import { isIPv4, isIPv6 } from 'node:net';

/**
 * Reading an IP address the way it arrives in `req.ip`, with no library: IPv4 as an unsigned 32-bit number, IPv6 as a 128-bit BigInt, an IPv4 address written in
 * IPv6 form (`::ffff:200.160.2.3`) as the IPv4 address it is. Anything that is not a plain address (a zone id, brackets, a port, a name) is refused (null).
 */
export type ParsedIp = { version: 4; value: number } | { version: 6; value: bigint };

const v4Value = (text: string): number | null => {
  if (!isIPv4(text)) return null;
  const [a, b, c, d] = text.split('.').map(Number) as [number, number, number, number];
  return ((a * 256 + b) * 256 + c) * 256 + d; // not `<<`: it would turn the top bit into a sign
};

/** The 128 bits of an IPv6 text (`::`, an embedded IPv4 tail and leading zeros included), or null. */
export function ipv6Value(text: string): bigint | null {
  if (!isIPv6(text) || text.includes('%')) return null;
  let body = text;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(body);
  if (tail) {
    const v4 = v4Value(tail[1]!);
    if (v4 === null) return null;
    body = `${body.slice(0, tail.index)}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = body.split('::');
  if (halves.length > 2) return null;
  const groups = (part: string) => (part === '' ? [] : part.split(':'));
  const head = groups(halves[0]!);
  const rest = halves.length === 2 ? groups(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = halves.length === 2 ? [...head, ...Array<string>(missing).fill('0'), ...rest] : head;
  let value = 0n;
  for (const g of all) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    value = (value << 16n) | BigInt(parseInt(g, 16));
  }
  return value;
}

export function parseIp(text: unknown): ParsedIp | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > 45) return null;
  const v4 = v4Value(text);
  if (v4 !== null) return { version: 4, value: v4 };
  const v6 = ipv6Value(text);
  if (v6 === null) return null;
  // ::ffff:a.b.c.d is the IPv4 address a.b.c.d (how a dual-stack server sees IPv4 clients)
  if (v6 >> 32n === 0xffffn) return { version: 4, value: Number(v6 & 0xffffffffn) };
  return { version: 6, value: v6 };
}

/** The ranges that never belong to a country: private, loopback, link-local, shared (CGNAT), documentation, benchmarking, multicast, reserved. */
const NON_PUBLIC_V4: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
];
const NON_PUBLIC_V6: ReadonlyArray<readonly [bigint, number]> = [
  [0n, 128], // ::
  [1n, 128], // ::1
  [0xfc00n << 112n, 7],
  [0xfe80n << 112n, 10],
  [0xffn << 120n, 8],
  [0x20010db8n << 96n, 32],
  [0x0064ff9bn << 96n, 96], // NAT64: the address inside is not the visitor's own
];

const inV4 = (value: number, [base, bits]: readonly [number, number]) =>
  Math.floor(value / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits));
const inV6 = (value: bigint, [base, bits]: readonly [bigint, number]) => value >> BigInt(128 - bits) === base >> BigInt(128 - bits);

/** True for an address that could be a visitor's own on the public internet. */
export const isPublicIp = (ip: ParsedIp): boolean =>
  ip.version === 4 ? !NON_PUBLIC_V4.some((r) => inV4(ip.value, r)) : !NON_PUBLIC_V6.some((r) => inV6(ip.value, r));
