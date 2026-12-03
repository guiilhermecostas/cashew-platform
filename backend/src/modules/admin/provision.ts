import { randomBytes } from 'node:crypto';
import {
  ROLE_PERMISSIONS,
  STAFF_PERMISSIONS,
  StaffPermissionSchema,
  StaffRoleSchema,
  closePermissions,
  emailSchema,
  roleFor,
  type StaffPermission,
  type StaffRole,
} from '@cashew/shared';
import { z } from 'zod';
import { isUniqueViolation } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { encryptField } from '../../lib/crypto.js';
import { AppError, parse } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { hashPassword } from '../../lib/password.js';
import { generateTotpSecret, staffTotpUri } from '../../lib/totp.js';
import { staffPermissions } from './access.js';
import { staffPasswordSubject } from './auth/lockout.js';
import { staffKey } from './second-factor.js';

/** Every sign-in lockout counter of an address: the password counters of each client network and the authenticator-code lock. */
export const clearLockouts = (ctx: Ctx, email: string) =>
  ctx.db.run('DELETE FROM login_attempts WHERE subject = ? OR key = ?', staffPasswordSubject(email), staffKey(email));

/**
 * Creating and re-issuing staff accounts from the command line: an operator with access to the database credentials runs `npm run admin:create`, which
 * hands over a one-time temporary password and the authenticator secret; the first sign-in replaces the password. This is how the FIRST administrator
 * is created. Everybody else is invited from the staff console (./invites): see ADR-0023.
 */
export interface StaffCredentials {
  id: string;
  email: string;
  /** The label of the access (`admin` = full access, `custom` = a hand-picked list). */
  role: StaffRole;
  permissions: StaffPermission[];
  /** Shown ONCE by the caller; only its hash is stored. The member must replace it at the first sign-in. */
  temporaryPassword: string;
  /** Base32 authenticator secret, shown ONCE (stored encrypted). */
  totpSecret: string;
  otpauthUri: string;
}

const NewStaffSchema = z
  .object({
    email: emailSchema,
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      // eslint-disable-next-line no-control-regex
      .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Invalid characters'),
    /** A preset (`support`, `reviewer`, `admin` = full access) ... */
    role: StaffRoleSchema.exclude(['custom']).optional(),
    /** ... or an explicit list (`--permissions merchants:read,payments:read`). Exactly one of the two. */
    permissions: z.array(StaffPermissionSchema).min(1).max(STAFF_PERMISSIONS.length).optional(),
  })
  .strict()
  .refine((v) => (v.role === undefined) !== (v.permissions === undefined), {
    message: 'Give either a role or a list of permissions, not both and not neither',
  });

/** 192 bits of randomness (32 URL-safe characters): far beyond any password policy, and nobody has to invent one. */
const temporaryPassword = () => randomBytes(24).toString('base64url');

async function secrets(ctx: Ctx, id: string, email: string) {
  const password = temporaryPassword();
  const secret = generateTotpSecret();
  return {
    password,
    secret,
    hash: await hashPassword(ctx.env.peppers, password),
    enc: encryptField(ctx.env.encryptionKey, secret, `staff:${id}:mfa`),
    uri: staffTotpUri(email, secret),
  };
}

export async function createStaff(
  ctx: Ctx,
  input: { email: string; name: string; role?: string | undefined; permissions?: string[] | undefined },
  createdBy = 'cli',
): Promise<StaffCredentials> {
  const parsed = parse(NewStaffSchema, input);
  const { email, name } = parsed;
  const permissions = closePermissions(parsed.role ? ROLE_PERMISSIONS[parsed.role] : (parsed.permissions ?? []));
  const role = roleFor(permissions);
  const id = newId('stf');
  const s = await secrets(ctx, id, email);
  const now = new Date().toISOString();
  try {
    await ctx.db.tx(async () => {
      await ctx.db.run(
        `INSERT INTO staff_users (id, email, name, role, permissions, password_hash, password_changed_at, must_change_password, mfa_secret_enc, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,1,?,?,?)`,
        id,
        email,
        name,
        role,
        JSON.stringify(permissions),
        s.hash,
        now,
        s.enc,
        now,
        createdBy,
      );
      await clearLockouts(ctx, email); // an address that was locked out before this account existed starts clean
      await ctx.audit.record('admin.staff.created', {}, { staffId: id, role, permissions, by: createdBy });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('conflict', 'A staff member with this e-mail address already exists.', 409);
    throw e;
  }
  return { id, email, role, permissions, temporaryPassword: s.password, totpSecret: s.secret, otpauthUri: s.uri };
}

/** Lost password or device: a new temporary password and a new authenticator secret; every session is signed out and the member must set a new password. */
export async function resetStaff(ctx: Ctx, rawEmail: string, resetBy = 'cli'): Promise<StaffCredentials> {
  const { email } = parse(z.object({ email: emailSchema }).strict(), { email: rawEmail });
  const staff = await ctx.db.one<{ id: string; email: string; role: StaffRole; permissions: string }>(
    'SELECT id, email, role, permissions FROM staff_users WHERE lower(email) = lower(?)',
    email,
  );
  if (!staff) throw new AppError('not_found', 'No staff member with this e-mail address.', 404);
  const s = await secrets(ctx, staff.id, staff.email);
  await ctx.db.tx(async () => {
    await ctx.db.run(
      'UPDATE staff_users SET password_hash = ?, password_changed_at = ?, must_change_password = 1, mfa_secret_enc = ?, mfa_last_step = NULL, reset_pending_at = NULL WHERE id = ?',
      s.hash,
      new Date().toISOString(),
      s.enc,
      staff.id,
    );
    // A reset started from the console is replaced by this one: its link must not work any more.
    await ctx.db.run(
      'UPDATE staff_resets SET revoked_at = ?, enrolment_secret_enc = NULL WHERE staff_id = ? AND completed_at IS NULL AND revoked_at IS NULL',
      new Date().toISOString(),
      staff.id,
    );
    await ctx.db.run(
      'UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL',
      new Date().toISOString(),
      staff.id,
    );
    await ctx.db.run('DELETE FROM staff_login_challenges WHERE staff_id = ?', staff.id);
    // The operator's recovery path also lifts any sign-in lockout (a stranger who knows the address could have caused one: AUDIT-HTTP-05).
    await clearLockouts(ctx, staff.email);
    await ctx.audit.record('admin.staff.reset', {}, { staffId: staff.id, by: resetBy });
  });
  return {
    id: staff.id,
    email: staff.email,
    role: staff.role,
    permissions: staffPermissions(staff),
    temporaryPassword: s.password,
    totpSecret: s.secret,
    otpauthUri: s.uri,
  };
}
