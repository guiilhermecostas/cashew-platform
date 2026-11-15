import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  AdminNotificationPageSchema,
  AdminNotificationSchema,
  AudienceCountSchema,
  CampaignPageSchema,
  CampaignPreviewSchema,
  CampaignSchema,
  MarketingSettingsSchema,
  type Audience,
  type CampaignCompose,
  type CampaignSend,
  type CampaignType,
  type NotificationCompose,
} from '@cashew/shared';
import { ADMIN_KEY, adminDelete, adminGet, adminPost, adminPut } from './api';

/** Notifications and e-mail campaigns of the staff console (ADR-0020 / ADR-0021). Query keys start with `admin`, so sign-out drops them all. */
const enc = encodeURIComponent;

export const NOTIFICATIONS_ADMIN_KEY = [ADMIN_KEY, 'notifications'] as const;
export const CAMPAIGNS_KEY = [ADMIN_KEY, 'campaigns'] as const;
export const MARKETING_SETTINGS_KEY = [ADMIN_KEY, 'marketing-settings'] as const;

export const useAdminNotifications = () =>
  useInfiniteQuery({
    queryKey: [...NOTIFICATIONS_ADMIN_KEY],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      adminGet('/notifications', {
        schema: AdminNotificationPageSchema,
        signal,
        query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const createNotification = (b: NotificationCompose) => adminPost('/notifications', b, { schema: AdminNotificationSchema });
export const updateNotification = (id: string, b: NotificationCompose) =>
  adminPut(`/notifications/${enc(id)}`, b, { schema: AdminNotificationSchema });
export const sendNotification = (id: string, confirmCount: number) =>
  adminPost(`/notifications/${enc(id)}/send`, { confirmCount }, { schema: AdminNotificationSchema });
export const deleteNotification = (id: string) => adminDelete(`/notifications/${enc(id)}`);
export const countNotificationAudience = (audience: Audience) =>
  adminPost('/notifications/audience-count', { audience }, { schema: AudienceCountSchema });

export const useCampaigns = () =>
  useInfiniteQuery({
    queryKey: [...CAMPAIGNS_KEY, 'list'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      adminGet('/marketing/campaigns', {
        schema: CampaignPageSchema,
        signal,
        query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

/** A running campaign is re-read every 3 seconds (progress); anything else is read once. */
export const useCampaign = (id: string | undefined) =>
  useQuery({
    queryKey: [...CAMPAIGNS_KEY, 'one', id],
    enabled: !!id,
    queryFn: ({ signal }) => adminGet(`/marketing/campaigns/${enc(id!)}`, { schema: CampaignSchema, signal }),
    refetchInterval: (q) => (q.state.data && ['sending', 'scheduled'].includes(q.state.data.status) ? 3000 : false),
    gcTime: 0,
  });

export const createCampaign = (b: CampaignCompose) => adminPost('/marketing/campaigns', b, { schema: CampaignSchema });
export const updateCampaign = (id: string, b: CampaignCompose) =>
  adminPut(`/marketing/campaigns/${enc(id)}`, b, { schema: CampaignSchema });
export const deleteCampaign = (id: string) => adminDelete(`/marketing/campaigns/${enc(id)}`);
export const previewCampaign = (id: string) => adminGet(`/marketing/campaigns/${enc(id)}/preview`, { schema: CampaignPreviewSchema });
export const countCampaignAudience = (type: CampaignType, audience: Audience) =>
  adminPost('/marketing/audience-count', { type, audience }, { schema: AudienceCountSchema });
export const sendCampaignTest = (id: string) => adminPost(`/marketing/campaigns/${enc(id)}/test`, {});
export const startCampaign = (id: string, b: CampaignSend) =>
  adminPost(`/marketing/campaigns/${enc(id)}/send`, b, { schema: CampaignSchema });
export const campaignAction = (id: string, action: 'pause' | 'resume' | 'cancel') =>
  adminPost(`/marketing/campaigns/${enc(id)}/${action}`, {}, { schema: CampaignSchema });

export const useMarketingSettings = () =>
  useQuery({
    queryKey: MARKETING_SETTINGS_KEY,
    queryFn: ({ signal }) => adminGet('/marketing/settings', { schema: MarketingSettingsSchema, signal }),
  });
export const saveMarketingSettings = (b: { perSecond: number; perDay: number; footerAddress: string }) =>
  adminPut('/marketing/settings', b, { schema: MarketingSettingsSchema });
