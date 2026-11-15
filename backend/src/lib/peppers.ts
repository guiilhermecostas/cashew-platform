/**
 * The pepper ring (ADR-0023). Every password is mixed with a server-side secret (the PEPPER) before Argon2. The ring lets a pepper be rotated without
 * a flag day: the id of the pepper a password was hashed with travels inside the stored hash (`pw:<id>:<argon2id string>`; the original, un-prefixed
 * form means the pepper `p1`, the original PASSWORD_PEPPER), a sign-in verifies with that pepper and, when it succeeds, rehashes under the active one.
 *
 *   PASSWORD_PEPPER         the original secret: the pepper `p1` (never has to change on a deployment that only has this variable)
 *   PASSWORD_PEPPERS        "p2:<secret>,p1:<secret>"  every pepper that may still be needed to VERIFY
 *   PASSWORD_PEPPER_ACTIVE  "p2"                       the one that HASHES (default: the first of the list, or `p1`)
 */
const PID = /^[a-z0-9_-]{1,16}$/;

export class PepperRing {
  readonly activeId: string;
  private readonly peppers: Map<string, string>;
  constructor(peppers: Record<string, string>, activeId: string) {
    const entries = Object.entries(peppers);
    if (entries.length === 0) throw new Error('The pepper ring has no pepper');
    for (const [id, secret] of entries) {
      if (!PID.test(id)) throw new Error(`Invalid pepper id "${id}": use 1-16 characters from a-z 0-9 _ -`);
      if (secret.length < 32) throw new Error(`The pepper ${id} must be at least 32 characters`);
    }
    if (!(activeId in peppers)) throw new Error(`The active pepper id "${activeId}" is not in the pepper ring`);
    this.peppers = new Map(entries);
    this.activeId = activeId;
  }
  static single(secret: string): PepperRing {
    return new PepperRing({ p1: secret }, 'p1');
  }
  /** Returns the ring, or an error text (so `loadEnv` can report it with the other problems). */
  static parse(spec: { peppers?: string | undefined; active?: string | undefined; legacy?: string | undefined }): PepperRing | string {
    const peppers: Record<string, string> = {};
    let first: string | null = null;
    if (spec.peppers?.trim()) {
      for (const part of spec.peppers.split(',')) {
        const i = part.indexOf(':');
        const id = part.slice(0, i).trim();
        const secret = part.slice(i + 1).trim();
        if (i < 1 || !secret) return 'PASSWORD_PEPPERS must look like "p2:<secret>,p1:<secret>"';
        if (id in peppers) return `PASSWORD_PEPPERS: the id "${id}" appears twice`;
        peppers[id] = secret;
        first ??= id;
      }
    }
    if (spec.legacy?.trim()) {
      if (!('p1' in peppers)) {
        peppers.p1 = spec.legacy.trim();
        first ??= 'p1';
      } else if (peppers.p1 !== spec.legacy.trim())
        return 'PASSWORD_PEPPER and the pepper `p1` of PASSWORD_PEPPERS are different secrets: remove one of them';
    }
    if (!first) return 'Set PASSWORD_PEPPER (at least 32 characters) or PASSWORD_PEPPERS';
    try {
      return new PepperRing(peppers, spec.active?.trim() || first);
    } catch (e) {
      return e instanceof Error ? e.message : 'invalid pepper configuration';
    }
  }
  get(id: string): string | undefined {
    return this.peppers.get(id);
  }
  get active(): string {
    return this.peppers.get(this.activeId)!;
  }
  ids(): string[] {
    return [...this.peppers.keys()];
  }
}

/** What the password helpers accept: a ring, or one bare secret (read as the pepper `p1`: the original behaviour). */
export type PepperMaterial = PepperRing | string;
export const asPeppers = (p: PepperMaterial): PepperRing => (typeof p === 'string' ? PepperRing.single(p) : p);
