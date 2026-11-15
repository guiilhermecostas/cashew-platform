import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { KycStatusSchema } from './enums.js';

/**
 * In-app notifications (ADR-0020) and e-mail campaigns (ADR-0021): what merchants read, what staff compose. Plain text everywhere: nothing here is
 * ever rendered as HTML (the web app shows text nodes; campaign e-mail uses the safe markup of ./campaign-markup.ts).
 */

// Built from strings on purpose: these are the control characters we REFUSE (every one except the line feed in a body).
// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp('[\\u0000-\\u0009\\u000b-\\u001f\\u007f]');
// eslint-disable-next-line no-control-regex
const CONTROL_ANY = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]');

/** One line of text: trimmed, no control characters, no line breaks (so it can never inject an e-mail header). */
const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !CONTROL_ANY.test(v), 'Invalid characters');
const multiline = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !CONTROL.test(v), 'Invalid characters');

// ── audience ────────────────────────────────────────────────────────────────
/** Who receives it. No filter at all = everyone. Filters are AND-ed; each list is OR-ed inside. */
export const AudienceSchema = z
  .object({
    kycStatus: z.array(KycStatusSchema).max(5).optional(),
    countries: z
      .array(z.string().regex(/^[A-Z]{2}$/))
      .max(60)
      .optional(),
    accountIds: z
      .array(z.string().regex(/^acct_[A-Za-z0-9_-]{16,40}$/))
      .max(200)
      .optional(),
  })
  .strict();
export type Audience = z.infer<typeof AudienceSchema>;
export const AudienceCountSchema = z.object({ count: z.number().int().min(0) });

// ── in-app notifications ────────────────────────────────────────────────────
export const NOTIFICATION_KINDS = ['info', 'success', 'warning', 'important'] as const;
export const NotificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

/** Only an in-app path (`/balances`, `/settings?tab=payouts`): never an external address, never `//host`. */
export const NotificationLinkSchema = z
  .string()
  .trim()
  .max(160)
  .regex(/^\/(?!\/)[A-Za-z0-9\-_/]{0,100}(\?[A-Za-z0-9=&_\-.%]{0,100})?$/, 'Use an in-app path such as /balances');

export const NotificationItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  kind: NotificationKindSchema,
  link: z.string().nullable(),
  createdAt: IsoDate,
  read: z.boolean(),
});
export type NotificationItem = z.infer<typeof NotificationItemSchema>;
export const NotificationPageSchema = paginated(NotificationItemSchema).extend({ unread: z.number().int().min(0) });
export type NotificationPageDto = z.infer<typeof NotificationPageSchema>;
export const ListNotificationsQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().max(200).optional() })
  .strict();

export const NotificationComposeSchema = z
  .object({
    title: line(1, 80),
    body: multiline(1, 600),
    kind: NotificationKindSchema.default('info'),
    link: NotificationLinkSchema.nullable().default(null),
    /** After this instant the notification is no longer shown. */
    expiresAt: IsoDate.nullable().default(null),
    audience: AudienceSchema.default({}),
  })
  .strict();
export type NotificationCompose = z.infer<typeof NotificationComposeSchema>;
export const NotificationSendSchema = z.object({ confirmCount: z.number().int().min(0) }).strict();
export const NOTIFICATION_STATUSES = ['draft', 'sent', 'deleted'] as const;
export const AdminNotificationSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  kind: NotificationKindSchema,
  link: z.string().nullable(),
  status: z.enum(NOTIFICATION_STATUSES),
  audience: AudienceSchema,
  expiresAt: IsoDate.nullable(),
  createdAt: IsoDate,
  sentAt: IsoDate.nullable(),
  createdBy: z.string().nullable(),
  recipients: z.number().int().min(0),
  read: z.number().int().min(0),
});
export type AdminNotificationDto = z.infer<typeof AdminNotificationSchema>;
export const AdminNotificationPageSchema = paginated(AdminNotificationSchema);
export const AdminListNotificationsQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().max(200).optional() })
  .strict();
export const AudienceCountRequestSchema = z.object({ audience: AudienceSchema.default({}) }).strict();

// ── e-mail campaigns ────────────────────────────────────────────────────────
export const CAMPAIGN_TYPES = ['marketing', 'service'] as const;
export const CampaignTypeSchema = z.enum(CAMPAIGN_TYPES);
export type CampaignType = z.infer<typeof CampaignTypeSchema>;
export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'sending', 'paused', 'sent', 'canceled', 'failed'] as const;
export const CampaignStatusSchema = z.enum(CAMPAIGN_STATUSES);
export type CampaignStatus = z.infer<typeof CampaignStatusSchema>;

export const CampaignComposeSchema = z
  .object({
    name: line(1, 80),
    subject: line(1, 120),
    preheader: line(0, 140).default(''),
    body: z.string().max(8000),
    type: CampaignTypeSchema.default('marketing'),
    audience: AudienceSchema.default({}),
  })
  .strict();
export type CampaignCompose = z.infer<typeof CampaignComposeSchema>;

export const CampaignCountsSchema = z.object({
  total: z.number().int(),
  queued: z.number().int(),
  sent: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
});
export const CampaignSchema = z.object({
  id: z.string(),
  name: z.string(),
  subject: z.string(),
  preheader: z.string(),
  body: z.string(),
  type: CampaignTypeSchema,
  status: CampaignStatusSchema,
  audience: AudienceSchema,
  scheduledAt: IsoDate.nullable(),
  startedAt: IsoDate.nullable(),
  completedAt: IsoDate.nullable(),
  createdAt: IsoDate,
  createdBy: z.string().nullable(),
  counts: CampaignCountsSchema,
});
export type CampaignDto = z.infer<typeof CampaignSchema>;
export const CampaignPageSchema = paginated(CampaignSchema);
export const ListCampaignsQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().max(200).optional() })
  .strict();

/** The word to type to confirm a send, by campaign type. The exact recipient count is confirmed as well. */
export const CAMPAIGN_CONFIRM_WORD: Record<CampaignType, string> = { marketing: 'SEND', service: 'SERVICE' };
export const CampaignSendSchema = z
  .object({
    confirmCount: z.number().int().min(0),
    confirmWord: z.string().trim().max(20),
    totpCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit code'),
    /** Null = start now. Otherwise at least a minute from now and within 30 days. */
    scheduledAt: IsoDate.nullable().default(null),
  })
  .strict();
export type CampaignSend = z.infer<typeof CampaignSendSchema>;
export const CampaignPreviewSchema = z.object({ subject: z.string(), errors: z.array(z.string()), recipients: z.number().int().min(0) });

export const MARKETING_LIMITS = { perSecondMax: 10, perDayMax: 5000, defaultPerSecond: 2, defaultPerDay: 500 } as const;
export const MarketingSettingsSchema = z.object({
  perSecond: z.number().int().min(1).max(MARKETING_LIMITS.perSecondMax),
  perDay: z.number().int().min(1).max(MARKETING_LIMITS.perDayMax),
  /** Printed in the footer of every campaign (CAN-SPAM asks for a postal address). */
  footerAddress: z.string().max(200),
  sentToday: z.number().int().min(0),
  updatedAt: IsoDate.nullable(),
});
export type MarketingSettingsDto = z.infer<typeof MarketingSettingsSchema>;
export const MarketingSettingsUpdateSchema = z
  .object({
    perSecond: z.number().int().min(1).max(MARKETING_LIMITS.perSecondMax),
    perDay: z.number().int().min(1).max(MARKETING_LIMITS.perDayMax),
    footerAddress: line(0, 200),
  })
  .strict();

// ── consent (merchant side) ─────────────────────────────────────────────────
export const MarketingPreferenceSchema = z.object({ optIn: z.boolean() }).strict();
export type MarketingPreference = z.infer<typeof MarketingPreferenceSchema>;
export const UnsubscribeRequestSchema = z.object({ token: z.string().min(20).max(300) }).strict();
