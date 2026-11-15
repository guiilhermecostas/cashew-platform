import { createHmac, hkdfSync } from 'node:crypto';

/**
 * The key ring (ADR-0023). Every secret the platform keeps at rest derives from MASTER keys of 32 random bytes, each with a short id (`kid`):
 *
 *   ENCRYPTION_KEYRING = "k2:<base64 32 bytes>,k1:<base64 32 bytes>"     every master key that may still be needed to READ data
 *   ENCRYPTION_ACTIVE  = "k2"                                          the one that WRITES (default: the first of the list)
 *   ENCRYPTION_KEY     = "<base64 32 bytes>"                           the original single key: it is the master key `k1` (nothing to change on
 *                                                                      a deployment that only has this variable)
 *
 * A master key is never used directly by the new format: every purpose gets its own sub-key, `HKDF-SHA256(master, salt, "cashew/<kind>/<purpose>")`
 * (kind `enc` = field encryption, `kek` = wrapping of file keys, `hmac` = keyed hashes). So a value encrypted for one purpose cannot be decrypted as
 * another even with the right master key, and one leaked sub-key (say, the sign-up code HMAC) does not open the identity documents.
 *
 * Rotation = add a new master key, make it active, run `npm run crypto:reencrypt`, then drop the old one (docs/runbooks/key-rotation.md).
 */
export const KDF_SALT = Buffer.from('cashew-kdf-v1');
const KID = /^[a-z0-9_-]{1,16}$/;

export type KeyKind = 'enc' | 'kek' | 'hmac';

/** Purposes of the field-encryption sub-keys (also the vocabulary of the AAD, see crypto.ts). */
export const ENC_PURPOSES = ['mfa', 'kyc', 'wallet', 'webhook', 'acquirer', 'pii', 'misc'] as const;
export type EncPurpose = (typeof ENC_PURPOSES)[number];

/** A key that is good enough to be a master key: 32 bytes with real entropy (not repeated bytes, not a pattern, not a short ASCII word padded out). */
export function assertKeyQuality(key: Buffer, name: string): void {
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes (base64)`);
  if (new Set(key).size < 16)
    throw new Error(`${name} does not look random (too few distinct bytes): generate one with \`npm run secrets:generate\``);
}

export class Keyring {
  private readonly masters: Map<string, Buffer>;
  private readonly memo = new Map<string, Buffer>();
  readonly activeKid: string;

  constructor(masters: Record<string, Buffer>, activeKid: string, opts: { checkQuality?: boolean } = {}) {
    const entries = Object.entries(masters);
    if (entries.length === 0) throw new Error('The key ring has no key');
    for (const [kid, key] of entries) {
      if (!KID.test(kid)) throw new Error(`Invalid key id "${kid}": use 1-16 characters from a-z 0-9 _ -`);
      if (opts.checkQuality !== false) assertKeyQuality(key, `Key ${kid}`);
      else if (key.length !== 32) throw new Error(`Key ${kid} must be 32 bytes`);
    }
    if (!(activeKid in masters)) throw new Error(`The active key id "${activeKid}" is not in the key ring`);
    this.masters = new Map(entries);
    this.activeKid = activeKid;
  }

  /** A ring that holds one key under the id `k1`: how the original single `ENCRYPTION_KEY` (and a raw Buffer given to the crypto helpers) is read. */
  static single(key: Buffer, opts: { checkQuality?: boolean } = {}): Keyring {
    return new Keyring({ k1: key }, 'k1', opts);
  }

  /**
   * Builds the ring from the environment. Returns an error text instead of throwing, so `loadEnv` can report it with the other problems.
   * `legacy` is ENCRYPTION_KEY: when present it is the master key `k1` unless the list already names a `k1`.
   */
  static parse(spec: { keyring?: string | undefined; active?: string | undefined; legacy?: string | undefined }): Keyring | string {
    const masters: Record<string, Buffer> = {};
    let first: string | null = null;
    const decode = (name: string, b64: string): Buffer | string => {
      const key = Buffer.from(b64, 'base64');
      return key.length === 32 ? key : `${name} must be 32 bytes, base64-encoded`;
    };
    if (spec.keyring?.trim()) {
      for (const part of spec.keyring.split(',')) {
        const [kid, b64, extra] = part.trim().split(':');
        if (!kid || !b64 || extra !== undefined) return 'ENCRYPTION_KEYRING must look like "k2:<base64>,k1:<base64>"';
        if (!KID.test(kid)) return `ENCRYPTION_KEYRING: invalid key id "${kid}" (use 1-16 characters from a-z 0-9 _ -)`;
        if (kid in masters) return `ENCRYPTION_KEYRING: the key id "${kid}" appears twice`;
        const key = decode(`ENCRYPTION_KEYRING key ${kid}`, b64);
        if (typeof key === 'string') return key;
        masters[kid] = key;
        first ??= kid;
      }
    }
    if (spec.legacy?.trim()) {
      const key = decode('ENCRYPTION_KEY', spec.legacy.trim());
      if (typeof key === 'string') return key;
      if (!('k1' in masters)) {
        masters.k1 = key;
        first ??= 'k1';
      } else if (!masters.k1!.equals(key))
        return 'ENCRYPTION_KEY and the key `k1` of ENCRYPTION_KEYRING are different keys: remove one of them';
    }
    if (!first) return 'Set ENCRYPTION_KEY (32 random bytes, base64) or ENCRYPTION_KEYRING';
    const active = spec.active?.trim() || first;
    try {
      return new Keyring(masters, active);
    } catch (e) {
      return e instanceof Error ? e.message : 'invalid encryption keys';
    }
  }

  kids(): string[] {
    return [...this.masters.keys()];
  }
  has(kid: string): boolean {
    return this.masters.has(kid);
  }
  /** A master key. Only the legacy (`v1`) readers and the re-encryption job use it directly. */
  master(kid: string): Buffer {
    const k = this.masters.get(kid);
    if (!k) throw new Error('Unknown key id');
    return k;
  }
  /** The sub-key of a purpose, derived under the master key `kid` (the active one by default). Cached: derivation runs once per (key, purpose). */
  sub(kind: KeyKind, purpose: string, kid: string = this.activeKid): Buffer {
    const cacheKey = `${kid}/${kind}/${purpose}`;
    let k = this.memo.get(cacheKey);
    if (!k) {
      k = Buffer.from(hkdfSync('sha256', this.master(kid), KDF_SALT, Buffer.from(`cashew/${kind}/${purpose}`), 32));
      this.memo.set(cacheKey, k);
    }
    return k;
  }
  /** `HMAC-SHA256(sub-key hmac/<purpose>, data)` as hex, under the active key (or `kid`). */
  hmac(purpose: string, data: string, kid: string = this.activeKid): string {
    return createHmac('sha256', this.sub('hmac', purpose, kid))
      .update(data)
      .digest('hex');
  }
  /** The HMAC under every master key of the ring, active first: what a value computed before a rotation may be compared against. */
  hmacAll(purpose: string, data: string): string[] {
    return [this.activeKid, ...this.kids().filter((k) => k !== this.activeKid)].map((kid) => this.hmac(purpose, data, kid));
  }
}

/** What the crypto helpers accept: a ring, or a bare 32-byte key (read as a ring with the single key `k1`: the original format). */
export type KeyMaterial = Keyring | Buffer;
export const asRing = (k: KeyMaterial): Keyring => (k instanceof Keyring ? k : Keyring.single(k, { checkQuality: false }));

// ── the process-wide ring ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// A few keyed hashes are needed where no `env` is at hand (the lockout key is built from a static method used all over the auth code). The server,
// the scripts and the tests register the ring once at start-up; asking for it before that is a programming error and fails loudly.
let processRing: Keyring | null = null;
export function setProcessKeyring(ring: Keyring): void {
  processRing = ring;
}
export function processKeyring(): Keyring {
  if (!processRing) throw new Error('The key ring has not been initialised (call setProcessKeyring at start-up)');
  return processRing;
}
/**
 * The key of a counter that must not be a membership oracle: `HMAC-SHA256(sub-key hmac/login-key, data)`. A dump of `login_attempts` (or of the `emailHash`
 * in the audit trail) can no longer confirm that a known address was ever tried. The counters are short-lived, so a rotation simply starts them afresh.
 */
export const lockoutKey = (data: string): string => processKeyring().hmac('login-key', data);
