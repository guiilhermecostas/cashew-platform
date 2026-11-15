import type { Mode } from '@cashew/shared';
import type { Db } from '../../db/client.js';
import { decryptField, encryptField, isLegacyCiphertext, sha256 } from '../../lib/crypto.js';
import type { KeyMaterial } from '../../lib/keyring.js';

/** A row of `acquirer_credentials` as stored: everything secret is inside `secrets_enc`. */
export interface AcquirerRow {
  provider: string;
  mode: Mode;
  secrets_enc: string;
  public_fields: string;
  secret_hints: string;
  provider_account: string | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string;
  version: number;
}

/** The fields of one provider and mode, split by sensitivity. */
export interface AcquirerFields {
  /** Encrypted at rest, never returned by any API. */
  secrets: Record<string, string>;
  /** Not secret (the publishable key): readable without the encryption key. */
  publicFields: Record<string, string>;
  /** Masked hints of the secrets (prefix and last 4 characters) for the console. */
  hints: Record<string, string>;
}

const COLUMNS =
  'provider, mode, secrets_enc, public_fields, secret_hints, provider_account, verified_at, created_at, updated_at, updated_by, version';

/**
 * The AAD binds a ciphertext to its own row AND to the state of that row: copied to another provider or mode it no longer decrypts, and neither does an
 * OLD ciphertext put back over a newer one (a revoked key coming back to life from a backup), because the row `version` and a digest of the (unauthenticated)
 * `public_fields` are part of it (AUDIT-DB-13). The first form, without them, is only read for rows written before (`legacyCredentialAad`).
 */
export const credentialAad = (provider: string, mode: Mode, version: number, publicFields: string) =>
  `acquirer:${provider}:${mode}:v${version}:${sha256(publicFields).slice(0, 16)}`;
const legacyCredentialAad = (provider: string, mode: Mode) => `acquirer:${provider}:${mode}`;

const asRecord = (json: string): Record<string, string> => {
  try {
    const v: unknown = JSON.parse(json);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
};

/**
 * Storage of the acquirer credentials (ADR-0019). Encryption and decryption happen here and nowhere else; rows are read and written only through
 * this class, so no other code can see a secret by accident. Every write bumps `version`, which the gateway registry watches.
 */
export class AcquirerStore {
  constructor(
    private readonly db: Db,
    private readonly key: KeyMaterial,
  ) {}

  /** `provider:mode` -> version. Cheap: no secret is read. */
  async versions(): Promise<Map<string, number>> {
    const rows = await this.db.all<{ provider: string; mode: string; version: number }>(
      'SELECT provider, mode, version FROM acquirer_credentials',
    );
    return new Map(rows.map((r) => [`${r.provider}:${r.mode}`, Number(r.version)]));
  }

  all(): Promise<AcquirerRow[]> {
    return this.db.all<AcquirerRow>(`SELECT ${COLUMNS} FROM acquirer_credentials ORDER BY provider, mode`);
  }

  /** `lock: true` (inside a transaction) takes the row lock: two administrators saving the same mode queue up. */
  async get(provider: string, mode: Mode, opts: { lock?: boolean } = {}): Promise<AcquirerRow | null> {
    return (
      (await this.db.one<AcquirerRow>(
        `SELECT ${COLUMNS} FROM acquirer_credentials WHERE provider = ? AND mode = ?${opts.lock ? ' FOR UPDATE' : ''}`,
        provider,
        mode,
      )) ?? null
    );
  }

  /** Decrypts a row. Throws when the ciphertext does not belong to that row or the key is not the one it was written with. */
  open(row: AcquirerRow): AcquirerFields {
    const aad = isLegacyCiphertext(row.secrets_enc)
      ? legacyCredentialAad(row.provider, row.mode)
      : credentialAad(row.provider, row.mode, Number(row.version), row.public_fields);
    const secrets = asRecord(decryptField(this.key, row.secrets_enc, aad));
    return { secrets, publicFields: asRecord(row.public_fields), hints: asRecord(row.secret_hints) };
  }

  /**
   * Inserts or replaces the credentials of a provider and mode; returns the new version. The ciphertext is bound to that version (see `credentialAad`),
   * so the write is a compare-and-swap on the version that was read: a concurrent save makes this one fail instead of storing a blob that no longer
   * matches its row.
   */
  async put(
    provider: string,
    mode: Mode,
    f: AcquirerFields,
    meta: { providerAccount: string | null; verifiedAt: string | null; staffId: string; now: string },
  ): Promise<number> {
    const publicFields = JSON.stringify(f.publicFields);
    // A concurrent save of the same row is not an error: the loser re-reads the version the winner wrote and saves on top of it ("the version counts both").
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.db.one<{ version: number }>(
        'SELECT version FROM acquirer_credentials WHERE provider = ? AND mode = ? FOR UPDATE',
        provider,
        mode,
      );
      const version = current ? Number(current.version) + 1 : 1;
      const row = await this.db.one<{ version: number }>(
        `INSERT INTO acquirer_credentials (provider, mode, secrets_enc, public_fields, secret_hints, provider_account, verified_at, created_at, updated_at, updated_by, version)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT (provider, mode) DO UPDATE SET
           secrets_enc = EXCLUDED.secrets_enc, public_fields = EXCLUDED.public_fields, secret_hints = EXCLUDED.secret_hints,
           provider_account = EXCLUDED.provider_account, verified_at = EXCLUDED.verified_at, updated_at = EXCLUDED.updated_at,
           updated_by = EXCLUDED.updated_by, version = EXCLUDED.version
         WHERE acquirer_credentials.version = EXCLUDED.version - 1
         RETURNING version`,
        provider,
        mode,
        encryptField(this.key, JSON.stringify(f.secrets), credentialAad(provider, mode, version, publicFields)),
        publicFields,
        JSON.stringify(f.hints),
        meta.providerAccount,
        meta.verifiedAt,
        meta.now,
        meta.now,
        meta.staffId,
        version,
      );
      if (row) return Number(row.version);
    }
    throw new Error('The credentials kept changing while saving: try again');
  }

  /** True when a row was removed. */
  async remove(provider: string, mode: Mode): Promise<boolean> {
    return (await this.db.run('DELETE FROM acquirer_credentials WHERE provider = ? AND mode = ?', provider, mode)).changes === 1;
  }
}
