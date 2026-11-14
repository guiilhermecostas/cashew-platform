import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PAYOUT_NETWORKS,
  PAYOUT_NETWORK_META,
  base58Decode,
  base58Encode,
  maskAddress,
  maskedWalletLabel,
  normalizeAddress,
  normalizeTxHash,
  sha256,
} from '@cashew/shared';

const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

describe('sha256 (used for the Tron checksum, shared with the browser)', () => {
  it('matches node:crypto on empty, short, block-boundary and long inputs', () => {
    for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 10_000]) {
      const b = Buffer.alloc(n, n % 251);
      expect(hex(sha256(b)), `length ${n}`).toBe(createHash('sha256').update(b).digest('hex'));
    }
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('base58', () => {
  it('round-trips, keeps leading zero bytes, and refuses characters outside the alphabet', () => {
    for (const bytes of [[0], [0, 0, 1, 2, 3], [255, 255, 255], Array.from({ length: 32 }, (_, i) => i * 7)]) {
      const u = Uint8Array.from(bytes);
      expect(Array.from(base58Decode(base58Encode(u))!)).toEqual(bytes);
    }
    for (const bad of ['', '0OIl', 'abc!', ' ']) expect(base58Decode(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('addresses, per network', () => {
  const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  const EVM = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
  const SOL = 'So11111111111111111111111111111111111111112';

  it('accepts valid ones and returns the canonical form', () => {
    expect(normalizeAddress('tron', TRON)).toBe(TRON);
    expect(normalizeAddress('tron', `  ${TRON}\n`)).toBe(TRON);
    for (const n of ['ethereum', 'bsc', 'polygon'] as const) {
      expect(normalizeAddress(n, EVM)).toBe(EVM.toLowerCase());
      expect(normalizeAddress(n, EVM.toLowerCase())).toBe(EVM.toLowerCase());
    }
    expect(normalizeAddress('solana', SOL)).toBe(SOL);
  });

  it('refuses the wrong shape, the wrong network, bad checksums and burn / zero addresses', () => {
    const bad: Array<[Parameters<typeof normalizeAddress>[0], string]> = [
      ['tron', ''],
      ['tron', TRON.slice(0, -1)], // 33 characters
      ['tron', `${TRON}x`],
      ['tron', `${TRON.slice(0, -1)}u`], // checksum
      ['tron', 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb'], // the black hole account
      ['tron', EVM],
      ['tron', `X${TRON.slice(1)}`],
      ['ethereum', TRON],
      ['ethereum', EVM.slice(0, -1)],
      ['ethereum', `${EVM}0`],
      ['ethereum', `0X${EVM.slice(2)}`],
      ['ethereum', EVM.replace('d', 'g')],
      ['bsc', '0x0000000000000000000000000000000000000000'],
      ['polygon', '0x000000000000000000000000000000000000dEaD'],
      ['solana', EVM],
      ['solana', '11111111111111111111111111111111'], // 32 zero bytes
      ['solana', 'So1111111111111111111111111111111111111111'], // too short once decoded
      ['solana', `${SOL}0`], // 0 is not in the alphabet
    ];
    for (const [n, a] of bad) expect(normalizeAddress(n, a), `${n} ${a}`).toBeNull();
  });

  it('every network has a name, a label and a placeholder, and a masked label never shows the middle of the address', () => {
    expect(PAYOUT_NETWORKS).toEqual(['tron', 'ethereum', 'bsc', 'polygon', 'solana']);
    for (const n of PAYOUT_NETWORKS) {
      const m = PAYOUT_NETWORK_META[n];
      expect(m.name && m.label && m.placeholder && m.addressHint, n).toBeTruthy();
    }
    expect(maskAddress(TRON)).toBe('TR7NHq…Lj6t');
    expect(maskedWalletLabel('tron', TRON)).toBe('Tron (TRC20) · TR7NHq…Lj6t');
    expect(maskAddress('short')).toBe('short');
    expect(maskAddress(EVM)).not.toContain(EVM.slice(10, 30));
  });
});

describe('transaction hashes, per network', () => {
  const evm = `0x${'ab'.repeat(32)}`;
  const tron = 'cd'.repeat(32);
  const sol = base58Encode(Uint8Array.from({ length: 64 }, (_, i) => i + 1));

  it('accepts the right shape for each network and canonicalises the case', () => {
    for (const n of ['ethereum', 'bsc', 'polygon'] as const) expect(normalizeTxHash(n, evm.toUpperCase().replace('0X', '0x'))).toBe(evm);
    expect(normalizeTxHash('tron', ` ${tron.toUpperCase()} `)).toBe(tron);
    expect(normalizeTxHash('solana', sol)).toBe(sol);
  });

  it('refuses another network’s shape, wrong lengths and junk', () => {
    expect(normalizeTxHash('tron', evm)).toBeNull();
    expect(normalizeTxHash('ethereum', tron)).toBeNull();
    expect(normalizeTxHash('ethereum', evm.slice(0, -1))).toBeNull();
    expect(normalizeTxHash('tron', `${tron}0`)).toBeNull();
    expect(normalizeTxHash('tron', `${tron.slice(0, -1)}g`)).toBeNull();
    expect(normalizeTxHash('solana', sol.slice(0, 40))).toBeNull();
    expect(normalizeTxHash('solana', evm)).toBeNull();
    for (const n of PAYOUT_NETWORKS) expect(normalizeTxHash(n, ''), n).toBeNull();
  });
});
