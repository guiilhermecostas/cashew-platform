import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setAdminCsrfToken, setCsrfToken } from '../../lib/api';
import { meetApiFor } from './api';

/** The two calls of a shared file (ADR-0043), over a fake XMLHttpRequest and a fake fetch: where they go, what they carry, how a failure reads. */
const PEER = '5'.repeat(32);
const FILE_ID = 'f'.repeat(32);

class FakeXhr {
  static last: FakeXhr;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown = null;
  status = 0;
  responseText = '';
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k.toLowerCase()] = v;
  }
  send(body: unknown) {
    this.body = body;
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.onload?.();
  }
}

beforeEach(() => {
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  setAdminCsrfToken('admin-csrf');
  setCsrfToken('user-csrf');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAdminCsrfToken(null);
  setCsrfToken(null);
});
const pdf = new File([new Uint8Array([37, 80, 68, 70])], 'plan.pdf', { type: 'application/pdf' });

describe('sharing a file', () => {
  it('posts the file as multipart to the place of the person, with the CSRF token of the door they came in by, and reports progress', async () => {
    const seen: number[] = [];
    const staff = meetApiFor('staff').shareFile(PEER, pdf, (n) => seen.push(n));
    const x = FakeXhr.last;
    expect([x.method, x.url]).toEqual(['POST', `/api/admin/meet/peers/${PEER}/files`]);
    expect(x.headers['x-csrf-token']).toBe('admin-csrf');
    expect(x.headers['content-type']).toBeUndefined(); // the browser writes the boundary
    const form = x.body as FormData;
    expect([...form.keys()]).toEqual(['file']);
    expect((form.get('file') as File).name).toBe('plan.pdf');
    x.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    x.upload.onprogress?.({ lengthComputable: false, loaded: 0, total: 0 }); // not computable: ignored
    x.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 });
    x.answer(201, { ok: true });
    await expect(staff).resolves.toBeUndefined();
    expect(seen).toEqual([0.25, 1]);

    const guest = meetApiFor('guest').shareFile(PEER, pdf);
    expect(FakeXhr.last.url).toBe(`/api/meet/peers/${PEER}/files`);
    expect(FakeXhr.last.headers['x-csrf-token']).toBe('user-csrf');
    FakeXhr.last.answer(201, { ok: true });
    await guest;
  });

  it('turns a refusal into an ApiError with the server’s own words, the status and the code', async () => {
    const p = meetApiFor('staff').shareFile(PEER, pdf);
    FakeXhr.last.answer(415, { error: { code: 'file_rejected', message: 'This file is a program or a script and cannot be shared.' } });
    await expect(p).rejects.toMatchObject({ status: 415, code: 'file_rejected', message: expect.stringContaining('program or a script') });
    const q = meetApiFor('staff').shareFile(PEER, pdf);
    FakeXhr.last.answer(502, '<html>bad gateway</html>');
    await expect(q).rejects.toMatchObject({ status: 502, code: 'unknown', message: 'The upload failed. Please try again.' });
  });

  it('a lost connection and a cancelled upload are network errors, never a success', async () => {
    const a = meetApiFor('staff').shareFile(PEER, pdf);
    FakeXhr.last.onerror?.();
    await expect(a).rejects.toMatchObject({ status: 0, code: 'network_error' });
    const b = meetApiFor('staff').shareFile(PEER, pdf);
    FakeXhr.last.onabort?.();
    await expect(b).rejects.toBeInstanceOf(ApiError);
  });
});

describe('downloading a file', () => {
  let clicked: Array<{ href: string; download: string }> = [];
  let revoked: string[] = [];
  beforeEach(() => {
    clicked = [];
    revoked = [];
    vi.useFakeTimers();
    URL.createObjectURL = vi.fn(() => 'blob:fake-1');
    URL.revokeObjectURL = vi.fn((u: string) => void revoked.push(u));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks the server for exactly that file with the page’s cookie, then offers the bytes for SAVING under the file name, and lets go of them', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await meetApiFor('guest').downloadFile(PEER, { id: FILE_ID, name: 'Quarterly plan.pdf' });
    expect(fetchMock).toHaveBeenCalledWith(`/api/meet/peers/${PEER}/files/${FILE_ID}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    });
    expect(clicked).toEqual([{ href: 'blob:fake-1', download: 'Quarterly plan.pdf' }]);
    expect(document.querySelector('a[download]')).toBeNull(); // the helper link is gone
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(10_000);
    expect(revoked).toEqual(['blob:fake-1']);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('application/octet-stream'); // never a type a browser would open
  });

  it('reads a refusal instead of saving it: the answer is shown as a message, not saved as a file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'not_found', message: 'This file does not exist or the meeting has ended.' } }), {
            status: 404,
          }),
      ),
    );
    await expect(meetApiFor('staff').downloadFile(PEER, { id: FILE_ID, name: 'a.pdf' })).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      message: 'This file does not exist or the meeting has ended.',
    });
    expect(clicked).toEqual([]);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('a network failure is a network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    await expect(meetApiFor('staff').downloadFile(PEER, { id: FILE_ID, name: 'a.pdf' })).rejects.toMatchObject({ code: 'network_error' });
  });
});
