import { useQuery } from '@tanstack/react-query';
import { AdminPixOutMerchantSchema, AdminPixSettingsSchema, type AdminPixSettings, type AdminPixTermsUpdate } from '@cashew/shared';
import { ADMIN_KEY, adminGet, adminPost, adminPut } from './api';

/** PIX OUT and the Pix rail's terms, as staff see them (ADR-0034). */
const enc = encodeURIComponent;
export const pixOutMerchantKey = (accountId: string) => [ADMIN_KEY, 'pix-out', accountId] as const;
export const PIX_SETTINGS_KEY = [ADMIN_KEY, 'pix-settings'] as const;

export const usePixOutMerchant = (accountId: string) =>
  useQuery({
    queryKey: pixOutMerchantKey(accountId),
    queryFn: ({ signal }) => adminGet(`/merchants/${enc(accountId)}/pix-out`, { schema: AdminPixOutMerchantSchema, signal }),
  });
/** The switch needs a fresh single-use authenticator code IN the request (an administrator only). */
export const switchMerchantPixOut = (accountId: string, enabled: boolean, totpCode: string) =>
  adminPost(`/merchants/${enc(accountId)}/pix-out/switch`, { enabled, totpCode }, { schema: AdminPixOutMerchantSchema });
export const saveMerchantPixTerms = (accountId: string, body: AdminPixTermsUpdate) =>
  adminPut(`/merchants/${enc(accountId)}/pix-terms`, body, { schema: AdminPixOutMerchantSchema });

export const usePixSettings = () =>
  useQuery({ queryKey: PIX_SETTINGS_KEY, queryFn: ({ signal }) => adminGet('/pix-settings', { schema: AdminPixSettingsSchema, signal }) });
export const savePixSettings = (body: AdminPixSettings) => adminPut('/pix-settings', body, { schema: AdminPixSettingsSchema });
