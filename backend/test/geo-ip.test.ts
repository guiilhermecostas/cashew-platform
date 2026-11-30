import { describe, expect, it } from 'vitest';
import { GEO_IPV4_DELTAS, GEO_IPV6_PREFIXES, GEO_SOURCE } from '../src/lib/geo/br-ranges.generated.js';
import { guessCountry } from '../src/lib/geo/brazil.js';
import { ipv6Value, isPublicIp, parseIp } from '../src/lib/geo/ip.js';
import { decodeIpv4, decodeIpv6, encodeIpv4, encodeIpv6, mergeIpv4, parseDelegated, renderModule } from '../src/lib/geo/ranges-build.js';

describe('reading an IP address', () => {
  it('reads IPv4 as an unsigned number (the top bit is not a sign) and refuses everything that is not a plain address', () => {
    expect(parseIp('0.0.0.0')).toEqual({ version: 4, value: 0 });
    expect(parseIp('200.160.2.3')).toEqual({ version: 4, value: ((200 * 256 + 160) * 256 + 2) * 256 + 3 });
    expect(parseIp('255.255.255.255')).toEqual({ version: 4, value: 4_294_967_295 });
    for (const bad of [
      '',
      ' ',
      '1.2.3',
      '1.2.3.4.5',
      '256.1.1.1',
      '01.2.3.4',
      'a.b.c.d',
      '1.2.3.4:80',
      '[::1]',
      'fe80::1%eth0',
      'localhost',
      "1.2.3.4'; --",
      null,
      undefined,
      42,
      {},
      'x'.repeat(60),
    ])
      expect(parseIp(bad), String(bad)).toBeNull();
  });

  it('reads IPv6 with "::", an embedded IPv4 tail and leading zeros, and an IPv4 address written in IPv6 form is that IPv4 address', () => {
    expect(ipv6Value('::')).toBe(0n);
    expect(ipv6Value('::1')).toBe(1n);
    expect(ipv6Value('2804:10::1')).toBe((0x2804n << 112n) | (0x10n << 96n) | 1n);
    expect(ipv6Value('2804:0010:0000:0000:0000:0000:0000:0001')).toBe(ipv6Value('2804:10::1'));
    expect(ipv6Value('1:2:3:4:5:6:7:8')).toBe(
      (1n << 112n) | (2n << 96n) | (3n << 80n) | (4n << 64n) | (5n << 48n) | (6n << 32n) | (7n << 16n) | 8n,
    );
    expect(ipv6Value('::1.2.3.4')).toBe(0x01020304n);
    expect(parseIp('::ffff:200.160.2.3')).toEqual(parseIp('200.160.2.3'));
    expect(parseIp('::ffff:c8a0:0203')).toEqual(parseIp('200.160.2.3'));
    for (const bad of ['1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1::2::3', 'g::1', '12345::1', ':1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8::'])
      expect(ipv6Value(bad), bad).toBeNull();
  });

  it("knows which addresses can be a visitor's own on the public internet", () => {
    for (const ip of [
      '10.1.2.3',
      '127.0.0.1',
      '192.168.0.10',
      '172.16.5.5',
      '172.31.255.255',
      '169.254.1.1',
      '100.64.0.1',
      '100.127.255.255',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '192.0.2.1',
      '198.51.100.7',
      '203.0.113.9',
      '::',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      '2001:db8::1',
    ])
      expect(isPublicIp(parseIp(ip)!), ip).toBe(false);
    for (const ip of [
      '8.8.8.8',
      '172.15.0.1',
      '172.32.0.1',
      '100.63.255.255',
      '100.128.0.1',
      '200.160.2.3',
      '2001:4860:4860::8888',
      '2804:10::1',
    ])
      expect(isPublicIp(parseIp(ip)!), ip).toBe(true);
  });
});

describe('is this address in Brazil?', () => {
  it.each([
    ['200.160.2.3', 'BR'], // registro.br / NIC.br
    ['::ffff:200.160.2.3', 'BR'], // the same, as a dual-stack server sees it
    ['2001:1280::1', 'BR'], // the first IPv6 block the registry lists for Brazil
    ['8.8.8.8', 'OTHER'],
    ['1.1.1.1', 'OTHER'],
    ['93.184.216.34', 'OTHER'],
    ['2001:4860:4860::8888', 'OTHER'],
    ['2606:4700:4700::1111', 'OTHER'],
    ['10.0.0.1', 'UNKNOWN'],
    ['127.0.0.1', 'UNKNOWN'],
    ['::1', 'UNKNOWN'],
    ['not an address', 'UNKNOWN'],
    ['', 'UNKNOWN'],
  ])('%s → %s', (ip, expected) => expect(guessCountry(ip)).toBe(expected));

  it('every block of the table matches at both ends and not just outside it (a binary search that is exact)', () => {
    const blocks = decodeIpv4(GEO_IPV4_DELTAS);
    expect(blocks.length).toBe(GEO_SOURCE.ipv4Blocks);
    const dotted = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
    for (const [start, count] of blocks.filter((_, i) => i % 7 === 0)) {
      expect(guessCountry(dotted(start)), `first of ${dotted(start)}`).toBe('BR');
      expect(guessCountry(dotted(start + count - 1)), `last of ${dotted(start)}`).toBe('BR');
      const before = start - 1;
      if (before >= 0 && !blocks.some(([s, c]) => before >= s && before < s + c) && isPublicIp(parseIp(dotted(before))!))
        expect(guessCountry(dotted(before)), `just before ${dotted(start)}`).toBe('OTHER');
      const after = start + count;
      if (after < 2 ** 32 && !blocks.some(([s, c]) => after >= s && after < s + c) && isPublicIp(parseIp(dotted(after))!))
        expect(guessCountry(dotted(after)), `just after ${dotted(start)}`).toBe('OTHER');
    }
  });

  it('every IPv6 prefix of the table matches at both ends', () => {
    expect(GEO_IPV6_PREFIXES.length).toBe(GEO_SOURCE.ipv6Prefixes);
    const text = (high: bigint, low: bigint) => {
      const all = (high << 64n) | low;
      return Array.from({ length: 8 }, (_, i) => ((all >> BigInt(112 - 16 * i)) & 0xffffn).toString(16)).join(':');
    };
    for (const entry of GEO_IPV6_PREFIXES.filter((_, i) => i % 11 === 0)) {
      const [first, length] = decodeIpv6(entry)!;
      const last = first + (1n << BigInt(64 - length)) - 1n;
      expect(guessCountry(text(first, 0n)), entry).toBe('BR');
      expect(guessCountry(text(last, 0xffffffffffffffffn)), entry).toBe('BR');
    }
  });

  it('the table says where it comes from, and is not empty', () => {
    expect(GEO_SOURCE).toMatchObject({ registry: 'LACNIC', country: 'BR' });
    expect(GEO_SOURCE.serial).toMatch(/^\d{8}$/);
    expect(GEO_SOURCE.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(GEO_SOURCE.ipv4Blocks).toBeGreaterThan(1_000);
    expect(GEO_SOURCE.ipv6Prefixes).toBeGreaterThan(1_000);
  });
});

describe('building the table from a registry file', () => {
  const FILE = [
    '2|lacnic|20261129|9|19870101|20261127|-0300',
    '# a comment',
    'lacnic|*|ipv4|*|3|summary',
    'lacnic|BR|ipv4|200.160.0.0|4096|20011016|assigned',
    'lacnic|BR|ipv4|200.160.16.0|4096|20010828|allocated', // touches the one above: one block
    'lacnic|BR|ipv4|177.0.0.0|65536|20100101|allocated',
    'lacnic|BR|ipv4|177.0.100.0|256|20100101|allocated', // inside the one above
    'lacnic|AR|ipv4|181.0.0.0|65536|20100101|allocated', // another country
    'lacnic|BR|ipv4|191.0.0.0|256|20100101|reserved', // not allocated
    'lacnic|BR|ipv6|2804:10::|32|20100101|allocated',
    'lacnic|BR|ipv6|2804:10::|32|20100101|allocated', // twice
    'lacnic|BR|ipv6|2001:1280::|32|20071219|allocated',
    'lacnic|BR|ipv6|2a00:1::|128|20071219|assigned', // a host route: skipped
    'lacnic|BR|asn|1234|1|20071219|allocated',
  ].join('\n');

  it("keeps only the country's allocated blocks, merged and sorted, with the registry's serial", () => {
    const built = parseDelegated(FILE, 'BR');
    expect(built.serial).toBe('20261129');
    expect(built.ipv4).toEqual([
      [parseIp('177.0.0.0')!.value as number, 65_536],
      [parseIp('200.160.0.0')!.value as number, 8_192],
    ]);
    expect(built.ipv6.map(encodeIpv6)).toEqual(['20011280/32', '28040010/32']);
  });

  it('encodes and decodes without loss, in both families', () => {
    const built = parseDelegated(FILE, 'BR');
    expect(decodeIpv4(encodeIpv4(built.ipv4))).toEqual(built.ipv4);
    for (const r of built.ipv6) expect(decodeIpv6(encodeIpv6(r))).toEqual(r);
    expect(
      mergeIpv4([
        [10, 5],
        [0, 10],
        [100, 1],
      ]),
    ).toEqual([
      [0, 15],
      [100, 1],
    ]);
    for (const bad of ['', 'zz/32', '2804/33', '2804001/32', '28040010/65', '28040010', '/32', '28040010/0'])
      expect(decodeIpv6(bad), bad).toBeNull();
  });

  it('refuses a file it cannot trust rather than writing half of it', () => {
    expect(() => parseDelegated('lacnic|BR|ipv4|200.160.0.0|4096|20011016|assigned', 'BR')).toThrow(/version line/);
    expect(() => parseDelegated(['2|lacnic|20261129|1|x|y|z', 'lacnic|BR|ipv4|300.1.1.1|256|20010101|allocated'].join('\n'), 'BR')).toThrow(
      /Malformed IPv4/,
    );
    expect(() => parseDelegated(['2|lacnic|20261129|1|x|y|z', 'lacnic|BR|ipv4|1.1.1.0|0|20010101|allocated'].join('\n'), 'BR')).toThrow(
      /Malformed IPv4/,
    );
    expect(() =>
      parseDelegated(['2|lacnic|20261129|1|x|y|z', 'lacnic|BR|ipv4|255.255.255.0|512|20010101|allocated'].join('\n'), 'BR'),
    ).toThrow(/past the end/);
    expect(() => parseDelegated(['2|lacnic|20261129|1|x|y|z', 'lacnic|BR|ipv6|nope|32|20010101|allocated'].join('\n'), 'BR')).toThrow(
      /Malformed IPv6/,
    );
  });

  it('writes a module that says what it is and where it comes from', () => {
    const source = renderModule(parseDelegated(FILE, 'BR'), {
      registry: 'LACNIC',
      file: 'delegated-lacnic-latest',
      generatedAt: '2026-11-30',
      country: 'BR',
    });
    expect(source).toContain('GENERATED by `npm run geo:update`');
    expect(source).toContain("serial: '20261129'");
    expect(source).toContain('ipv4Blocks: 2');
    expect(source).toContain("'20011280/32'");
  });
});
