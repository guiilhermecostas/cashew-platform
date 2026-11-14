import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { StaffSessionSchema, STAFF_PERMISSIONS } from '@cashew/shared';
import { makeApp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});
afterEach(() => {
  delete process.env.RENDER_GIT_COMMIT;
});

describe('x-build-id', () => {
  it('is on API answers, errors and unknown routes alike, and is `dev` when no commit is known', async () => {
    for (const url of ['/healthz', '/api/auth/session', '/api/admin/overview', '/api/nothing-here']) {
      const r = await t.app.inject({ method: 'GET', url });
      expect(r.headers['x-build-id'], url).toBe('dev');
    }
  });

  it('carries the first 12 characters of the running commit', async () => {
    process.env.RENDER_GIT_COMMIT = '28cc47c1234567890abcdef';
    const other = await makeApp();
    try {
      const r = await other.app.inject({ method: 'GET', url: '/healthz' });
      expect(r.headers['x-build-id']).toBe('28cc47c12345');
    } finally {
      await other.app.close();
    }
  });
});

describe('a session from a newer server is still readable by an older page', () => {
  const base = {
    staff: { id: 'stf_1', email: 'a@example.com', name: 'A', role: 'admin' },
    mustChangePassword: false,
    stepUpUntil: null,
    csrfToken: 'x',
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  it('drops permissions it does not know instead of failing the whole session', () => {
    const parsed = StaffSessionSchema.parse({ ...base, permissions: ['merchants:read', 'something:from-the-future', 'fees:read'] });
    expect(parsed.permissions).toEqual(['merchants:read', 'fees:read']);
  });
  it('keeps every known permission, and still refuses a malformed session', () => {
    expect(StaffSessionSchema.parse({ ...base, permissions: [...STAFF_PERMISSIONS] }).permissions).toEqual([...STAFF_PERMISSIONS]);
    expect(StaffSessionSchema.safeParse({ ...base, permissions: 'merchants:read' }).success).toBe(false);
    expect(StaffSessionSchema.safeParse({ ...base, permissions: [], staff: { ...base.staff, role: 'root' } }).success).toBe(false);
  });
});
