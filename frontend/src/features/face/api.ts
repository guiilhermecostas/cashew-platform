import { FACE_META_HEADER, FACE_TOKEN_HEADER, FaceSessionSchema, type FaceMeta, type FaceSessionDto } from '@cashew/shared';
import { clockOffset } from './timeline';

/**
 * The two public calls of the capture page. The token IS the credential: it goes in the `x-face-token` header only, never in a URL. The page has no
 * session and the server ignores cookies on these routes (the opening call omits them; the upload goes through XHR, for its progress, and a browser
 * sends same-origin cookies on XHR whatever `withCredentials` says: harmless, since nothing on the server reads them here).
 * They do not use `lib/api.ts` on purpose: that wrapper carries the CSRF token and sign-out handling of the signed-in app.
 */

/** Why a call failed, in the terms the page needs: it decides what the person is told and whether trying again can help. */
export type FaceFailure =
  | 'invalid' //     the link is not valid, expired or replaced: the server never says which
  | 'already' //     a recording was already received through this link
  | 'too_large' //   the recording is bigger than the limit
  | 'rejected' //    the server could not accept this recording (format, content, consent): record again
  | 'busy' //        too many requests from this address
  | 'network' //     the server could not be reached: trying again can help
  | 'server'; //     the server failed: trying again can help

export class FaceCallError extends Error {
  constructor(public readonly kind: FaceFailure) {
    super(kind);
    this.name = 'FaceCallError';
  }
}

const failureFor = (status: number): FaceFailure => {
  if (status === 404 || status === 410) return 'invalid';
  if (status === 409) return 'already';
  if (status === 413) return 'too_large';
  if (status === 429) return 'busy';
  if (status >= 500) return 'server';
  return 'rejected';
};

export interface OpenedSession {
  session: FaceSessionDto;
  /** Server clock minus device clock, in ms. */
  offsetMs: number;
}

/** Opens the link. The first call marks it as opened on the server. */
export async function openFaceSession(token: string, signal?: AbortSignal): Promise<OpenedSession> {
  let res: Response;
  try {
    res = await fetch('/api/face/open', {
      method: 'POST',
      headers: { accept: 'application/json', [FACE_TOKEN_HEADER]: token },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: signal ?? null,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new FaceCallError('network');
  }
  if (!res.ok) throw new FaceCallError(failureFor(res.status));
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON: handled below */
  }
  const parsed = FaceSessionSchema.safeParse(data);
  if (!parsed.success) throw new FaceCallError('server');
  return { session: parsed.data, offsetMs: clockOffset(res.headers.get('date'), Date.now()) };
}

/**
 * Sends the recording as the raw body (XHR, because fetch cannot report upload progress). `blob.type` is the bare `video/webm` or `video/mp4`.
 * Resolves when the server answered `{ recorded: true }`.
 */
export function uploadFaceVideo(token: string, blob: Blob, meta: FaceMeta, onProgress?: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/face/video');
    xhr.withCredentials = false;
    xhr.timeout = 120_000; // a slow mobile connection still gets two minutes for a video of a few MB
    xhr.setRequestHeader('accept', 'application/json');
    xhr.setRequestHeader('content-type', blob.type);
    xhr.setRequestHeader(FACE_TOKEN_HEADER, token);
    xhr.setRequestHeader(FACE_META_HEADER, JSON.stringify(meta));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new FaceCallError('network'));
    xhr.onabort = () => reject(new FaceCallError('network'));
    xhr.ontimeout = () => reject(new FaceCallError('network'));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        let ok = false;
        try {
          ok = (JSON.parse(xhr.responseText) as { recorded?: unknown })?.recorded === true;
        } catch {
          /* not JSON */
        }
        if (ok) resolve();
        else reject(new FaceCallError('server'));
        return;
      }
      reject(new FaceCallError(failureFor(xhr.status)));
    };
    xhr.send(blob);
  });
}
