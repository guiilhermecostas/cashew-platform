import { isIPv4, isIPv6 } from 'node:net';
import { ipv6Value } from './ip.js';

/**
 * Turns the public "delegated statistics" file of a regional internet registry (the list of who was given which block of addresses, and in which country) into
 * the compact tables `brazil.ts` searches. Pure functions, no I/O: `scripts/update-geo-ranges.ts` downloads the file and writes the result, and the tests
 * feed these functions small samples. Only the lines of the home country are kept.
 */
export interface BuiltRanges {
  /** The registry's own serial (a date), copied into the generated file so anybody can see how old the data is. */
  serial: string;
  /** Merged, sorted, `[start, count]` of IPv4 addresses. */
  ipv4: Array<[number, number]>;
  /** Sorted `[high 64 bits as BigInt, prefix length ≤ 64]`. */
  ipv6: Array<[bigint, number]>;
}

const ipv4Number = (s: string): number => {
  const [a, b, c, d] = s.split('.').map(Number) as [number, number, number, number];
  return ((a * 256 + b) * 256 + c) * 256 + d;
};

/** Reads one registry file. Lines that are not `registry|CC|ipv4|start|count|date|status` or `…|ipv6|prefix|length|…` of the country are ignored; malformed ones of the country are ERRORS (a half-read file is never written). */
export function parseDelegated(text: string, country: string): BuiltRanges {
  const lines = text.split(/\r?\n/);
  let serial = '';
  const ipv4: Array<[number, number]> = [];
  const ipv6: Array<[bigint, number]> = [];
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const f = line.split('|');
    if (/^\d+(\.\d+)?$/.test(f[0] ?? '')) {
      serial = f[2] ?? ''; // the version line: `2|lacnic|20261129|…`
      continue;
    }
    if (f[1] !== country || (f[2] !== 'ipv4' && f[2] !== 'ipv6')) continue;
    if (f[6] !== 'allocated' && f[6] !== 'assigned') continue;
    const where = `line ${index + 1}`;
    if (f[2] === 'ipv4') {
      const count = Number(f[4]);
      if (!isIPv4(f[3] ?? '') || !Number.isInteger(count) || count < 1) throw new Error(`Malformed IPv4 entry at ${where}`);
      const start = ipv4Number(f[3]!);
      if (start + count > 2 ** 32) throw new Error(`IPv4 block past the end of the address space at ${where}`);
      ipv4.push([start, count]);
    } else {
      const length = Number(f[4]);
      const value = isIPv6(f[3] ?? '') ? ipv6Value(f[3]!) : null;
      if (value === null || !Number.isInteger(length) || length < 1 || length > 128) throw new Error(`Malformed IPv6 entry at ${where}`);
      if (length > 64) continue; // never an allocation to a network: a host route, which cannot say where a visitor is
      ipv6.push([value >> 64n, length]);
    }
  }
  if (!serial) throw new Error('The file has no version line');
  return { serial, ipv4: mergeIpv4(ipv4), ipv6: dedupeIpv6(ipv6) };
}

/** Sorts and joins blocks that overlap or touch, so the table is as short as it can be and a binary search is exact. */
export function mergeIpv4(ranges: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [start, count] of sorted) {
    const last = out[out.length - 1];
    if (last && start <= last[0] + last[1]) last[1] = Math.max(last[1], start + count - last[0]);
    else out.push([start, count]);
  }
  return out;
}

function dedupeIpv6(ranges: ReadonlyArray<readonly [bigint, number]>): Array<[bigint, number]> {
  const seen = new Set<string>();
  const out: Array<[bigint, number]> = [];
  for (const [value, length] of [...ranges].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]))) {
    const key = `${value}/${length}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([value, length]);
  }
  return out;
}

/** `[gap, count, gap, count…]`: each block as the distance from the end of the one before (the first from 0) and its size. Numbers stay short, the file stays small. */
export function encodeIpv4(ranges: ReadonlyArray<readonly [number, number]>): number[] {
  const out: number[] = [];
  let end = 0;
  for (const [start, count] of ranges) {
    out.push(start - end, count);
    end = start + count;
  }
  return out;
}
export function decodeIpv4(deltas: readonly number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let end = 0;
  for (let i = 0; i + 1 < deltas.length; i += 2) {
    const start = end + deltas[i]!;
    out.push([start, deltas[i + 1]!]);
    end = start + deltas[i + 1]!;
  }
  return out;
}

/** `'28040010/32'`: the first `length` bits of the address as hex digits (rounded up to a digit), then the length. */
export const encodeIpv6 = ([value, length]: readonly [bigint, number]): string =>
  `${value
    .toString(16)
    .padStart(16, '0')
    .slice(0, Math.ceil(length / 4))}/${length}`;
export function decodeIpv6(entry: string): [bigint, number] | null {
  const m = /^([0-9a-f]{1,16})\/(\d{1,2})$/.exec(entry);
  if (!m) return null;
  const length = Number(m[2]);
  if (length < 1 || length > 64 || m[1]!.length !== Math.ceil(length / 4)) return null;
  return [BigInt(`0x${m[1]!.padEnd(16, '0')}`), length];
}

/** The source of `br-ranges.generated.ts`. */
export function renderModule(built: BuiltRanges, meta: { registry: string; file: string; generatedAt: string; country: string }): string {
  const wrap = (items: string[], per: number) => {
    const rows: string[] = [];
    for (let i = 0; i < items.length; i += per) rows.push(`  ${items.slice(i, i + per).join(', ')},`);
    return rows.join('\n');
  };
  return `// GENERATED by \`npm run geo:update\` (backend/src/scripts/update-geo-ranges.ts). Do not edit by hand: run the script again.
// What it is: the blocks of IP addresses the registry ${meta.registry} lists for ${meta.country} (file ${meta.file}, serial ${built.serial}), read on ${meta.generatedAt}.
// How it is used: lib/geo/brazil.ts tells "is this visitor in ${meta.country}?" with it, on the server, with no call to anybody (ADR-0033).
export const GEO_SOURCE = {
  registry: '${meta.registry}',
  file: '${meta.file}',
  country: '${meta.country}',
  serial: '${built.serial}',
  generatedAt: '${meta.generatedAt}',
  ipv4Blocks: ${built.ipv4.length},
  ipv6Prefixes: ${built.ipv6.length},
} as const;

/** IPv4 blocks as \`[gap, count, gap, count…]\`: the distance from the end of the block before (the first: from 0) and the number of addresses. */
export const GEO_IPV4_DELTAS: readonly number[] = [
${wrap(encodeIpv4(built.ipv4).map(String), 14)}
];

/** IPv6 prefixes as \`'<first bits as hex>/<length>'\`. */
export const GEO_IPV6_PREFIXES: readonly string[] = [
${wrap(
  built.ipv6.map((r) => `'${encodeIpv6(r)}'`),
  8,
)}
];
`;
}
