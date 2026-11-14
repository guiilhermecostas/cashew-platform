/**
 * Payout networks: USDT is withdrawn to a wallet on one of these chains (ADR-0017). ONE table says everything the product needs to know about a
 * network: its name, how an address and a transaction hash look, and the validators for both. The API, the web app and the staff console all use it,
 * so a wallet that the web app accepts is exactly a wallet the API accepts.
 *
 * Nothing here talks to a blockchain (no explorer, no node): validation is purely syntactic (format, length, checksum where the chain has one).
 * Sending funds to a well-formed address on the WRONG network cannot be detected from the address alone, which is why the UI says it plainly.
 */
import { z } from 'zod';

export const PAYOUT_NETWORKS = ['tron', 'ethereum', 'bsc', 'polygon', 'solana'] as const;
export type PayoutNetwork = (typeof PAYOUT_NETWORKS)[number];
export const PayoutNetworkSchema = z.enum(PAYOUT_NETWORKS);

export interface PayoutNetworkMeta {
  /** "Tron", shown with the standard: "Tron (TRC20)". */
  name: string;
  /** The token standard the network is usually called by. */
  standard: string;
  /** What the merchant picks from: "Tron (TRC20)". */
  label: string;
  /** A syntactically valid address shape, for placeholders only (never a real wallet). */
  placeholder: string;
  /** One line under the address field. */
  addressHint: string;
}
export const PAYOUT_NETWORK_META: Record<PayoutNetwork, PayoutNetworkMeta> = {
  tron: {
    name: 'Tron',
    standard: 'TRC20',
    label: 'Tron (TRC20)',
    placeholder: 'T… (34 characters)',
    addressHint: 'Starts with T and has 34 characters.',
  },
  ethereum: {
    name: 'Ethereum',
    standard: 'ERC20',
    label: 'Ethereum (ERC20)',
    placeholder: '0x… (42 characters)',
    addressHint: 'Starts with 0x and has 42 characters.',
  },
  bsc: {
    name: 'BNB Smart Chain',
    standard: 'BEP20',
    label: 'BNB Smart Chain (BEP20)',
    placeholder: '0x… (42 characters)',
    addressHint: 'Starts with 0x and has 42 characters.',
  },
  polygon: {
    name: 'Polygon',
    standard: 'Polygon PoS',
    label: 'Polygon',
    placeholder: '0x… (42 characters)',
    addressHint: 'Starts with 0x and has 42 characters.',
  },
  solana: {
    name: 'Solana',
    standard: 'SPL',
    label: 'Solana',
    placeholder: 'Base58 address (32–44 characters)',
    addressHint: 'A Base58 address of 32 to 44 characters.',
  },
};
export const isPayoutNetwork = (v: unknown): v is PayoutNetwork =>
  typeof v === 'string' && (PAYOUT_NETWORKS as readonly string[]).includes(v);
export const networkLabel = (n: PayoutNetwork): string => PAYOUT_NETWORK_META[n].label;

// ── SHA-256 (Tron's address checksum). Small and dependency-free so this file runs in the browser and on the server alike. ──
const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be,
  0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
  0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
  0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
  0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function sha256(data: Uint8Array): Uint8Array {
  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((data.length * 8) / 0x100000000));
  view.setUint32(padded.length - 4, (data.length * 8) >>> 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h[0]!,
      b = h[1]!,
      c = h[2]!,
      d = h[3]!,
      e = h[4]!,
      f = h[5]!,
      g = h[6]!,
      hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]!);
  return out;
}

// ── Base58 (Bitcoin alphabet) ──────────────────────────────────────────────
// The Base58 alphabet (Bitcoin): digits and letters without 0, O, I and l. Written in runs so the source holds no long random-looking literal.
const B58 = ['123456789', 'ABCDEFGH', 'JKLMN', 'PQRSTUVWXYZ', 'abcdefghijk', 'mnopqrstuvwxyz'].join('');
const B58_INDEX = new Map([...B58].map((c, i) => [c, i]));

/** Decodes a Base58 string; null on any character outside the alphabet. Leading `1`s are leading zero bytes. */
export function base58Decode(s: string): Uint8Array | null {
  if (s.length === 0) return null;
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = B58_INDEX.get(ch);
    if (carry === undefined) return null;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j]! * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== '1') break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

/** Base58 encoding (used by tests and tooling; the product only ever decodes). */
export function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const b of bytes) {
    let carry = b;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (const b of bytes) {
    if (b !== 0) break;
    out += '1';
  }
  for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i]!];
  return out;
}

// ── addresses ──────────────────────────────────────────────────────────────
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** The zero address and the usual burn address: funds sent there are gone for good. */
const EVM_BURN = new Set(['0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dead']);
/** Tron's "black hole" account (the address that decodes to 0x41 followed by 20 zero bytes). */
const TRON_BURN = new Set(['T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb']);

function validTron(a: string): boolean {
  if (a.length !== 34 || a[0] !== 'T' || TRON_BURN.has(a)) return false;
  const raw = base58Decode(a);
  if (!raw || raw.length !== 25 || raw[0] !== 0x41) return false;
  const check = sha256(sha256(raw.subarray(0, 21))).subarray(0, 4);
  return check.every((b, i) => b === raw[21 + i]);
}
function validSolana(a: string): boolean {
  if (a.length < 32 || a.length > 44) return false;
  const raw = base58Decode(a);
  return !!raw && raw.length === 32 && raw.some((b) => b !== 0); // 32 bytes, and not the all-zero system address
}

/**
 * The canonical form of a wallet address for a network, or null when it is not valid. Surrounding spaces are tolerated (copy and paste);
 * EVM addresses are stored lower-case (their mixed-case checksum is optional and is not required here); Tron and Solana are case-sensitive.
 */
export function normalizeAddress(network: PayoutNetwork, raw: string): string | null {
  const a = raw.trim();
  switch (network) {
    case 'tron':
      return validTron(a) ? a : null;
    case 'ethereum':
    case 'bsc':
    case 'polygon': {
      if (!EVM_ADDRESS.test(a)) return null;
      const low = a.toLowerCase();
      return EVM_BURN.has(low) ? null : low;
    }
    case 'solana':
      return validSolana(a) ? a : null;
  }
}

/** What a transaction hash looks like on each network (syntax only): EVM `0x` + 64 hex, Tron 64 hex, Solana a Base58 signature of 64 bytes. */
export function normalizeTxHash(network: PayoutNetwork, raw: string): string | null {
  const h = raw.trim();
  switch (network) {
    case 'tron':
      return /^[0-9a-fA-F]{64}$/.test(h) ? h.toLowerCase() : null;
    case 'ethereum':
    case 'bsc':
    case 'polygon':
      return /^0x[0-9a-fA-F]{64}$/.test(h) ? h.toLowerCase() : null;
    case 'solana': {
      if (h.length < 80 || h.length > 90) return null;
      const b = base58Decode(h);
      return b && b.length === 64 ? h : null;
    }
  }
}

/** "TXyz12…9aBc": enough to recognise a wallet, never enough to use it. Safe to show and to e-mail. */
export function maskAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}
export const maskedWalletLabel = (network: PayoutNetwork, address: string): string =>
  `${PAYOUT_NETWORK_META[network].label} · ${maskAddress(address)}`;
