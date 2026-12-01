import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { FULL_ACCESS_CONFIRMATION, ROLE_PERMISSIONS, STAFF_PERMISSIONS, closePermissions, type StaffPermission } from '@cashew/shared';
import { migrations } from '../src/db/migrations/index.js';
import { migrate } from '../src/db/migrate.js';
import { ensureAppRole } from '../src/db/provision.js';
import { createStaff } from '../src/modules/admin/provision.js';
import { staffPermissions } from '../src/modules/admin/access.js';
import { makeApp, uniqueEmail, type TestCtx } from './helpers.js';
import { makeStaff, staffClient, staffCode, staffLogin } from './admin-helpers.js';
import { ADMIN_ROUTES, bodyFor, fill, type Method } from './support/admin-routes.js';
import { createEmptyDatabase } from './support/pg.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const BASE = '/api/admin';
const m0014 = migrations.find((m) => m.id === '0014_staff_invites')!.sql;

describe('migration 0014: permissions as data', () => {
  const insert = (
    db: { run: (sql: string, ...p: (string | number | null)[]) => Promise<unknown> },
    id: string,
    role: string,
    permissions?: string,
  ) =>
    db.run(
      `INSERT INTO staff_users (id, email, name, role, ${permissions ? 'permissions, ' : ''}password_hash, password_changed_at, must_change_password, mfa_secret_enc, created_at)
       VALUES (?,?,?,?,${permissions ? '?,' : ''}'x','2026-01-01T00:00:00.000Z',0,'x','2026-01-01T00:00:00.000Z')`,
      id,
      `${id}@example.com`,
      id,
      role,
      ...(permissions ? [permissions] : []),
    );

  it('a member created before it keeps EXACTLY what the role gave (support and reviewer), admin keeps everything, a chosen list is never overwritten, and running it again changes nothing', async () => {
    const db = await createEmptyDatabase();
    await ensureAppRole(db.admin, inject('pg').appPassword);
    await migrate(db.admin);
    // the rows as they were before the migration: no list yet (the default), whatever the role
    await insert(db.admin, 'stf_support', 'support');
    await insert(db.admin, 'stf_reviewer', 'reviewer');
    await insert(db.admin, 'stf_admin', 'admin');
    await insert(db.admin, 'stf_custom', 'custom', '["audit:read"]');
    await db.admin.script(m0014);
    const read = async (id: string) =>
      JSON.parse(
        (await db.admin.one<{ permissions: string }>('SELECT permissions FROM staff_users WHERE id = ?', id))!.permissions,
      ) as string[];
    expect((await read('stf_support')).sort()).toEqual([...ROLE_PERMISSIONS.support].sort());
    expect((await read('stf_reviewer')).sort()).toEqual([...ROLE_PERMISSIONS.reviewer].sort());
    // the list frozen in the migration is the catalogue AS IT WAS (a permission added later, such as the chargebacks ones, is not in it: for `admin` the
    // code reads "every permission of the catalogue", so a member labelled admin is never short of a new one)
    const addedLater = [
      'chargebacks:read',
      'chargebacks:manage',
      'reserves:read',
      'reserves:manage',
      'pix_out:manage',
      'merchants:reset_password',
    ];
    expect((await read('stf_admin')).sort()).toEqual(STAFF_PERMISSIONS.filter((p) => !addedLater.includes(p)).sort());
    expect(await read('stf_custom')).toEqual(['audit:read']);
    const snapshot = JSON.stringify(await db.admin.all('SELECT id, role, permissions FROM staff_users ORDER BY id'));
    await db.admin.script(m0014);
    expect(JSON.stringify(await db.admin.all('SELECT id, role, permissions FROM staff_users ORDER BY id'))).toBe(snapshot);
  });

  it('the database refuses an unknown role label and a permissions value that is not a list', async () => {
    const db = await createEmptyDatabase();
    await ensureAppRole(db.admin, inject('pg').appPassword);
    await migrate(db.admin);
    await insert(db.admin, 'stf_ok', 'custom', '[]'); // custom is allowed
    await expect(insert(db.admin, 'stf_bad_role', 'root')).rejects.toThrow(/staff_users_role_check/);
    await expect(insert(db.admin, 'stf_bad_list', 'support', 'payments:read')).rejects.toThrow(/staff_users_permissions_json/);
  });

  it('staff_invites: Row Level Security on, the application role may read and write it, and the Data API roles have nothing', async () => {
    const db = await createEmptyDatabase();
    await ensureAppRole(db.admin, inject('pg').appPassword);
    await migrate(db.admin);
    const rls = await db.admin.one<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname = 'staff_invites'");
    expect(rls!.relrowsecurity).toBe(true);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const has = await db.admin.one<{ r: boolean }>(
        "SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ?) THEN has_table_privilege(?, 'public.staff_invites', 'SELECT') ELSE false END AS r",
        role,
        role,
      );
      expect(has!.r, role).toBe(false);
    }
    const grants = await db.admin.all<{ privilege_type: string }>(
      "SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee = 'cashew_app' AND table_name = 'staff_invites'",
    );
    expect(grants.map((g) => g.privilege_type).sort()).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
    // one OPEN invitation per address, whatever the letter case
    const now = '2026-11-14T00:00:00.000Z';
    await insert(db.admin, 'stf_inviter', 'admin');
    const ins = (id: string, email: string) =>
      db.admin.run(
        `INSERT INTO staff_invites (id, email, permissions, role, token_hash, expires_at, created_by, created_at, last_sent_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        id,
        email,
        '[]',
        'custom',
        id,
        now,
        'stf_inviter',
        now,
        now,
      );
    await ins('inv_1', 'Same@Example.com');
    await expect(ins('inv_2', 'same@example.com')).rejects.toThrow(/uq_staff_invite_open_email/);
    await db.admin.run("UPDATE staff_invites SET revoked_at = ? WHERE id = 'inv_1'", now);
    await ins('inv_2', 'same@example.com'); // closed ones do not count
    await expect(db.admin.run("UPDATE staff_invites SET expires_at = 'tomorrow' WHERE id = 'inv_2'")).rejects.toThrow(/expires_at/);
  });
});

describe('the command line', () => {
  it('creates a member from a preset (the stored list is the preset) or from an explicit list (closed, and labelled)', async () => {
    const ctx = t.app.ctx;
    const r = await createStaff(ctx, { email: uniqueEmail(), name: 'Preset', role: 'reviewer' });
    expect(r.role).toBe('reviewer');
    expect(r.permissions).toEqual(closePermissions(ROLE_PERMISSIONS.reviewer));
    const a = await createStaff(ctx, { email: uniqueEmail(), name: 'Full', role: 'admin' });
    expect(a.role).toBe('admin');
    expect(a.permissions).toEqual([...STAFF_PERMISSIONS]);
    const c = await createStaff(ctx, { email: uniqueEmail(), name: 'Picked', permissions: ['kyc:review'] });
    expect(c.role).toBe('custom');
    expect(c.permissions).toEqual(closePermissions(['kyc:review']));
    const row = await t.db.one<{ permissions: string; role: string }>('SELECT permissions, role FROM staff_users WHERE id = ?', c.id);
    expect(JSON.parse(row!.permissions)).toEqual(c.permissions);
    expect(row!.role).toBe('custom');
    const same = await createStaff(ctx, { email: uniqueEmail(), name: 'Same as support', permissions: [...ROLE_PERMISSIONS.support] });
    expect(same.role).toBe('support'); // the label follows the set
    const all = await createStaff(ctx, { email: uniqueEmail(), name: 'Everything', permissions: [...STAFF_PERMISSIONS] });
    expect(all.role).toBe('admin');
  });

  it('refuses both or neither, a custom "role", unknown permissions and an empty list', async () => {
    const ctx = t.app.ctx;
    const base = { email: uniqueEmail(), name: 'Nope' };
    for (const over of [
      {},
      { role: 'admin', permissions: ['payments:read'] },
      { role: 'custom' },
      { permissions: [] },
      { permissions: ['root'] },
      { role: 'superuser' },
    ])
      await expect(createStaff(ctx, { ...base, ...over })).rejects.toThrow();
  });
});

describe('every route × every single permission', () => {
  // A member holding ONE permission (plus what it needs) may use exactly the routes that need something in that set: no more, no less.
  for (const perm of STAFF_PERMISSIONS) {
    it(`${perm}`, async () => {
      const held = closePermissions([perm]);
      const s = await makeStaff(t, 'admin', { permissions: [perm] });
      expect(staffPermissions({ role: s.role, permissions: JSON.stringify(held) })).toEqual(held);
      const { c } = await staffLogin(t, s);
      for (const [m, url, need] of ADMIN_ROUTES) {
        const r = await c.req(m as Method, fill(url), m === 'POST' || m === 'PUT' || m === 'PATCH' ? bodyFor(url) : undefined);
        if (held.includes(need)) expect([401, 403], `${perm}: ${m} ${url}`).not.toContain(r.status);
        else {
          expect(r.status, `${perm}: ${m} ${url}`).toBe(403);
          expect(r.body.error.code).toBe('forbidden');
        }
      }
    });
  }

  it('an unreadable permissions value grants nothing (fail closed), and admin does not depend on it', () => {
    expect(staffPermissions({ role: 'custom', permissions: 'not json' })).toEqual([]);
    expect(staffPermissions({ role: 'custom', permissions: '{"a":1}' })).toEqual([]);
    expect(staffPermissions({ role: 'custom', permissions: '[1,null,"payments:read",{"x":1}]' })).toEqual(['payments:read']);
    expect(staffPermissions({ role: 'admin', permissions: 'broken' })).toEqual([...STAFF_PERMISSIONS]);
    expect(staffPermissions({ role: 'support', permissions: '["audit:read"]' })).toEqual(['audit:read']); // the stored list is what counts for non-admins
  });
});

describe('changing a member’s access', () => {
  const patch = async (
    c: Awaited<ReturnType<typeof staffClient>>['c'],
    actor: { id: string; secret: string },
    target: string,
    permissions: string[],
    over: Record<string, unknown> = {},
  ) => c.patch(`${BASE}/staff/${target}/permissions`, { permissions, totpCode: await staffCode(t, actor), ...over });

  it('applies at once, even to a session that is already open, and the session shows the new access', async () => {
    const { c: ac, staff } = await staffClient(t, 'admin');
    const m = await makeStaff(t, 'admin', { permissions: ['payments:read', 'audit:read'] });
    const { c: mc } = await staffLogin(t, m);
    expect((await mc.get(`${BASE}/payments`)).status).toBe(200);
    const r = await patch(ac, staff, m.id, ['audit:read']);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ id: m.id, role: 'custom', permissions: ['audit:read'] });
    expect((await mc.get(`${BASE}/payments`)).status).toBe(403); // the same cookie, no new sign-in
    expect((await mc.get(`${BASE}/audit`)).status).toBe(200);
    const session = await mc.get(`${BASE}/auth/session`);
    expect(session.body.permissions).toEqual(['audit:read']);
    expect(session.body.staff.role).toBe('custom');
  });

  it('closes the set under what each permission needs, labels it, and lists it', async () => {
    const { c, staff } = await staffClient(t, 'admin');
    const m = await makeStaff(t, 'support');
    const r = await patch(c, staff, m.id, ['kyc:review']);
    expect(r.body.permissions).toEqual(closePermissions(['kyc:review']));
    expect(r.body.permissions).toContain('merchants:read');
    const back = await patch(c, staff, m.id, [...ROLE_PERMISSIONS.support]);
    expect(back.body.role).toBe('support'); // exactly the preset: the label follows
    const list = (await c.get(`${BASE}/staff`)).body.data as Array<{ id: string; permissions: string[]; role: string }>;
    expect(list.find((x) => x.id === m.id)).toMatchObject({ role: 'support' });
    expect(list.find((x) => x.id === m.id)!.permissions.sort()).toEqual(closePermissions(ROLE_PERMISSIONS.support).sort());
  });

  it('every permission is FULL ACCESS (typed word) and makes an administrator', async () => {
    const { c, staff } = await staffClient(t, 'admin');
    const m = await makeStaff(t, 'support');
    expect((await patch(c, staff, m.id, [...STAFF_PERMISSIONS])).status).toBe(400);
    const ok = await patch(c, staff, m.id, [...STAFF_PERMISSIONS], { confirmFullAccess: FULL_ACCESS_CONFIRMATION });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.role).toBe('admin');
    expect(ok.body.permissions).toEqual([...STAFF_PERMISSIONS]);
  });

  it('needs a fresh single-use authenticator code (that code is the confirmation: no step-up window is needed), and a refused request changes nothing', async () => {
    const { c, staff } = await staffClient(t, 'admin');
    const m = await makeStaff(t, 'support');
    const before = (await t.db.one<{ permissions: string }>('SELECT permissions FROM staff_users WHERE id = ?', m.id))!.permissions;
    expect((await patch(c, staff, m.id, ['audit:read'], { totpCode: '000000' })).status).toBe(401);
    expect((await c.patch(`${BASE}/staff/${m.id}/permissions`, { permissions: ['audit:read'] })).status).toBe(400);
    expect((await t.db.one<{ permissions: string }>('SELECT permissions FROM staff_users WHERE id = ?', m.id))!.permissions).toBe(before);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    const code = await staffCode(t, staff);
    {
      const r = await c.patch(`${BASE}/staff/${m.id}/permissions`, { permissions: ['audit:read'], totpCode: code });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    expect((await c.patch(`${BASE}/staff/${m.id}/permissions`, { permissions: ['payments:read'], totpCode: code })).status).toBe(401); // replay
    const after = JSON.parse(
      (await t.db.one<{ permissions: string }>('SELECT permissions FROM staff_users WHERE id = ?', m.id))!.permissions,
    );
    expect(after).toEqual(['audit:read']);
  });

  it('cannot change your own access, an unknown member, or a malformed id; bad bodies are 400', async () => {
    const { c, staff } = await staffClient(t, 'admin');
    expect((await patch(c, staff, staff.id, ['payments:read'])).status).toBe(409);
    expect((await patch(c, staff, 'stf_doesnotexist0000000000', ['payments:read'])).status).toBe(404);
    expect((await patch(c, staff, 'not-an-id', ['payments:read'])).status).toBe(404);
    const m = await makeStaff(t, 'support');
    for (const permissions of [[], ['root'], ['payments:read', 'payments:read']])
      expect((await patch(c, staff, m.id, permissions)).status).toBe(400);
    expect((await patch(c, staff, m.id, ['payments:read'], { role: 'admin' })).status).toBe(400); // strict
  });

  it('a manager can only touch members whose access is within theirs, and only give what they hold', async () => {
    const mgr = await makeStaff(t, 'admin', { permissions: ['staff:manage', 'payments:read', 'merchants:read'] });
    const { c } = await staffLogin(t, mgr);
    const small = await makeStaff(t, 'admin', { permissions: ['payments:read'] });
    const big = await makeStaff(t, 'admin', { permissions: ['payments:read', 'audit:read'] });
    const boss = await makeStaff(t, 'admin');
    expect((await patch(c, mgr, small.id, ['merchants:read'])).status).toBe(200); // within their own access
    expect((await patch(c, mgr, small.id, ['audit:read'])).status).toBe(403); // beyond what they hold
    expect((await patch(c, mgr, big.id, ['payments:read'])).status).toBe(403); // the member holds audit:read, which the manager does not
    expect((await patch(c, mgr, boss.id, ['payments:read'])).status).toBe(403); // an administrator is out of reach
    expect((await patch(c, mgr, small.id, [...STAFF_PERMISSIONS], { confirmFullAccess: FULL_ACCESS_CONFIRMATION })).status).toBe(403);
    expect((await patch(c, mgr, mgr.id, ['payments:read'])).status).toBe(409);
  });

  it('disabling and enabling follow the same rule: a manager cannot disable someone with more access than their own', async () => {
    const mgr = await makeStaff(t, 'admin', { permissions: ['staff:manage', 'payments:read'] });
    const { c } = await staffLogin(t, mgr);
    const boss = await makeStaff(t, 'admin');
    const small = await makeStaff(t, 'admin', { permissions: ['payments:read'] });
    const { stepUp } = await import('./admin-helpers.js');
    await stepUp(t, c, mgr);
    expect((await c.post(`${BASE}/staff/${boss.id}/disable`)).status).toBe(403);
    const ok = await c.post(`${BASE}/staff/${small.id}/disable`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.disabledAt).not.toBeNull();
    expect((await c.post(`${BASE}/staff/${small.id}/enable`)).body.disabledAt).toBeNull();
  });

  it('is audited with the permission names before and after', async () => {
    const { c, staff } = await staffClient(t, 'admin');
    const m = await makeStaff(t, 'admin', { permissions: ['payments:read'] });
    await patch(c, staff, m.id, ['audit:read', 'fees:manage']);
    const a = await t.db.one<{ meta: string }>(
      "SELECT meta FROM audit_log WHERE type = 'admin.staff.permissions_changed' ORDER BY id DESC LIMIT 1",
    );
    const meta = JSON.parse(a!.meta);
    expect(meta).toMatchObject({ staffId: staff.id, targetStaffId: m.id, role: 'custom' });
    expect(meta.before).toEqual(['payments:read']);
    expect(meta.after).toEqual(expect.arrayContaining(['audit:read', 'fees:manage', 'fees:read']));
  });

  it('two administrators demoting each other at the same moment never leave the console without a full-access member', async () => {
    const t2 = await makeApp();
    try {
      const a = await makeStaff(t2, 'admin');
      const b = await makeStaff(t2, 'admin');
      const { c: ca } = await staffLogin(t2, a);
      const { c: cb } = await staffLogin(t2, b);
      const [ra, rb] = await Promise.all([
        ca.patch(`${BASE}/staff/${b.id}/permissions`, { permissions: ['payments:read'], totpCode: await staffCode(t2, a) }),
        cb.patch(`${BASE}/staff/${a.id}/permissions`, { permissions: ['payments:read'], totpCode: await staffCode(t2, b) }),
      ]);
      const statuses = [ra.status, rb.status].sort();
      expect(statuses[0]).toBe(200);
      expect([403, 409]).toContain(statuses[1]);
      const left = await t2.db.all("SELECT id FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL");
      expect(left.length).toBe(1);
    } finally {
      await t2.app.close();
    }
  });
});

describe('what a member can do is what they hold, nothing else', () => {
  it('a member with a hand-picked access sees exactly that in the staff list and the session, and the nav-relevant permissions list is closed', async () => {
    const picked = ['payments:read', 'payouts:process'] as StaffPermission[];
    const m = await makeStaff(t, 'admin', { permissions: picked });
    const { c, session } = await staffLogin(t, m);
    expect(session.permissions).toEqual(closePermissions(picked));
    expect(session.permissions).toContain('payouts:read'); // the page of the action they can take
    expect((await c.get(`${BASE}/withdrawals`)).status).toBe(200);
    expect((await c.get(`${BASE}/merchants`)).status).toBe(403);
  });

  it('a disabled member keeps nothing: their open session stops working at once', async () => {
    const { c: ac, staff } = await staffClient(t, 'admin');
    const m = await makeStaff(t, 'admin', { permissions: ['payments:read'] });
    const { c: mc } = await staffLogin(t, m);
    expect((await mc.get(`${BASE}/payments`)).status).toBe(200);
    const { stepUp } = await import('./admin-helpers.js');
    await stepUp(t, ac, staff);
    expect((await ac.post(`${BASE}/staff/${m.id}/disable`)).status).toBe(200);
    expect((await mc.get(`${BASE}/payments`)).status).toBe(401);
  });
});
