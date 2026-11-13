import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, setAdminCsrfToken, setAdminUnauthorizedHandler, setCsrfToken, setUnauthorizedHandler } from './api';
import { ADMIN_AUTH_CHANNEL, ADMIN_NAMES, AUTH_CHANNEL, openAuthSync } from './authSync';

const respond = (status: number, body: unknown = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
  setAdminCsrfToken(null);
  setUnauthorizedHandler(null);
  setAdminUnauthorizedHandler(null);
});

describe('api realms', () => {
  it('sends the merchant CSRF token on merchant calls and the staff one on staff calls, never the other', async () => {
    setCsrfToken('merchant-token');
    setAdminCsrfToken('staff-token');
    const f = respond(200);
    vi.stubGlobal('fetch', f);
    await api('/api/payments', { method: 'POST', body: {} });
    await api('/api/admin/x', { method: 'POST', body: {}, realm: 'admin' });
    const sent = (i: number) => (f.mock.calls[i] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(sent(0)['x-csrf-token']).toBe('merchant-token');
    expect(sent(1)['x-csrf-token']).toBe('staff-token');
  });

  it('sends no CSRF token at all when the realm has none (no fallback to the other realm)', async () => {
    setCsrfToken('merchant-token');
    const f = respond(200);
    vi.stubGlobal('fetch', f);
    await api('/api/admin/x', { method: 'POST', body: {}, realm: 'admin' });
    expect(((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>)['x-csrf-token']).toBeUndefined();
  });

  it('a 401 on a staff call only runs the staff handler, and the other way round', async () => {
    const merchant = vi.fn();
    const staff = vi.fn();
    setUnauthorizedHandler(merchant);
    setAdminUnauthorizedHandler(staff);
    vi.stubGlobal('fetch', respond(401, { error: { code: 'unauthorized', message: 'no' } }));
    await expect(api('/api/admin/x', { realm: 'admin' })).rejects.toMatchObject({ status: 401 });
    expect(staff).toHaveBeenCalledTimes(1);
    expect(merchant).not.toHaveBeenCalled();
    await expect(api('/api/payments')).rejects.toMatchObject({ status: 401 });
    expect(merchant).toHaveBeenCalledTimes(1);
    expect(staff).toHaveBeenCalledTimes(1);
  });

  it('an expected 401 (sign-in, session probe) runs no handler', async () => {
    const staff = vi.fn();
    setAdminUnauthorizedHandler(staff);
    vi.stubGlobal('fetch', respond(401, { error: { code: 'unauthorized', message: 'no' } }));
    await expect(api('/api/admin/auth/session', { realm: 'admin', expect401: true })).rejects.toBeDefined();
    expect(staff).not.toHaveBeenCalled();
  });
});

describe('auth sync realms', () => {
  class FakeChannel {
    static all: FakeChannel[] = [];
    onmessage: ((e: MessageEvent) => void) | null = null;
    constructor(public name: string) {
      FakeChannel.all.push(this);
    }
    postMessage(data: unknown) {
      for (const c of FakeChannel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
    }
    close() {
      FakeChannel.all = FakeChannel.all.filter((c) => c !== this);
    }
  }
  beforeEach(() => {
    FakeChannel.all = [];
    vi.stubGlobal('BroadcastChannel', FakeChannel);
  });

  it('a staff sign-out reaches other staff tabs but not merchant tabs', () => {
    const merchantTab = vi.fn();
    const staffTab = vi.fn();
    const staffOther = openAuthSync(staffTab, ADMIN_NAMES);
    const merchantOther = openAuthSync(merchantTab);
    const staffHere = openAuthSync(() => undefined, ADMIN_NAMES);
    staffHere.post('logout');
    expect(staffTab).toHaveBeenCalledWith('logout');
    expect(merchantTab).not.toHaveBeenCalled();
    expect(FakeChannel.all.map((c) => c.name).sort()).toEqual([ADMIN_AUTH_CHANNEL, ADMIN_AUTH_CHANNEL, AUTH_CHANNEL].sort());
    staffOther.close();
    merchantOther.close();
    staffHere.close();
  });
});
