import {
  KycStateSchema,
  OkSchema,
  type PayoutAccountRequestBody,
  type DocumentSide,
  type DocumentType,
  type KycBusinessStep,
  type KycDetailsRequest,
  type KycStateDto,
} from '@cashew/shared';
import { ApiError, get, getCsrfToken, post, api, del } from '../../lib/api';

export const kycKey = ['kyc'] as const;

export const getKyc = () => get('/api/kyc', { schema: KycStateSchema });
export const saveBusiness = (body: KycBusinessStep) => api('/api/kyc/business', { method: 'PUT', body, schema: KycStateSchema });
export const saveDetails = (body: KycDetailsRequest) => api('/api/kyc/details', { method: 'PUT', body, schema: KycStateSchema });
export const deleteDocument = (id: string) => del(`/api/kyc/documents/${encodeURIComponent(id)}`, { schema: KycStateSchema });
export const addPayoutAccount = (body: PayoutAccountRequestBody) => post('/api/kyc/payout-accounts', body, { schema: KycStateSchema });
export const deletePayoutAccount = (id: string) => del(`/api/kyc/payout-accounts/${encodeURIComponent(id)}`, { schema: KycStateSchema });
export const submitKyc = () => post('/api/kyc/submit', {}, { schema: KycStateSchema });
/**
 * A new e-mail with a new link (the older one stops working). The server answers when it is allowed (cooldown, hourly and daily limits); the caller
 * reads the state again afterwards, so nothing depends on the shape of the answer.
 */
export const resendFaceEmail = () => post('/api/kyc/face/resend', {});
export const resendVerificationEmail = () => post('/api/auth/verify-email/resend', {}, { schema: OkSchema });
export const documentDownloadUrl = (id: string) => `/api/kyc/documents/${encodeURIComponent(id)}/download`;

/**
 * Multipart upload with progress (fetch cannot report upload progress, XHR can).
 * Mirrors lib/api.ts: same-origin cookie, CSRF header from memory, every failure becomes an ApiError.
 */
export function uploadDocument(
  choice: { type: DocumentType; kind: string; side: DocumentSide },
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<KycStateDto> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/kyc/documents');
    xhr.setRequestHeader('accept', 'application/json');
    const csrf = getCsrfToken();
    if (csrf) xhr.setRequestHeader('x-csrf-token', csrf);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, 'network_error', 'We could not reach Cash.ew. Check your connection and try again.'));
    xhr.onabort = () => reject(new ApiError(0, 'network_error', 'The upload was cancelled.'));
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const parsed = KycStateSchema.safeParse(data);
        if (parsed.success) resolve(parsed.data);
        else reject(new ApiError(xhr.status, 'unknown', 'Received an unexpected response from the server.'));
        return;
      }
      const env = (data as { error?: { code?: ApiError['code']; message?: string; fields?: Record<string, string> } } | null)?.error;
      reject(new ApiError(xhr.status, env?.code ?? 'unknown', env?.message ?? 'The upload failed. Please try again.', env?.fields));
    };
    const form = new FormData();
    form.append('type', choice.type);
    form.append('kind', choice.kind);
    form.append('side', choice.side);
    form.append('file', file, file.name);
    xhr.send(form);
  });
}
