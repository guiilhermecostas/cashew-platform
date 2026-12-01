import { z } from 'zod';
import { IsoDate } from './common.js';

/**
 * Face verification for Brazilian accounts (ADR-0031): after the KYC application is submitted, the e-mail address of the person who submitted it (verified at
 * sign-up) gets a message, in Brazilian Portuguese, with a link that expires in 5 minutes. The link opens a page that records a short video (look to one side,
 * to the other, then smile) with the camera of a phone or computer.
 * Staff watch the recording next to the documents. One contract for the merchant's screens, the public capture page and the staff console;
 * reference for engineers: docs/face-verification.md.
 */
export const FACE_COUNTRY = 'BR';

/**
 * Face verification of an account that is ALREADY approved (ADR-0036): staff ask for a new recording; until it is recorded (or staff cancel) money cannot
 * leave the account. The same words on every surface the hold refuses (the API's message, the dashboard's notice), like `ACCOUNT_BLOCKED_MESSAGE`.
 */
export const FACE_HOLD_MESSAGE =
  'Withdrawals are paused until you complete the face verification we e-mailed you. Open the link in that message to continue.';

export const FACE_LIMITS = {
  /** How long the link in the e-mail works, from the moment it is sent. */
  linkMinutes: 5,
  /** The recording, as the browser makes it (WebM on most phones, MP4 on iPhones). */
  maxVideoBytes: 20 * 1024 * 1024,
  maxDurationSeconds: 30,
  /** Seconds the person is asked to hold each movement. */
  stepSeconds: 4,
  /** A new e-mail: not more often than this, and at most `maxSendsPerHour` per account. */
  resendCooldownSeconds: 60,
  maxSendsPerHour: 5,
} as const;

export const FACE_VIDEO_MIME = ['video/webm', 'video/mp4'] as const;
export type FaceVideoMime = (typeof FACE_VIDEO_MIME)[number];

/** The movements, in the order the person is asked to make them. */
export const FACE_STEPS = ['left', 'right', 'smile'] as const;
export const FaceStepSchema = z.enum(FACE_STEPS);
export type FaceStep = z.infer<typeof FaceStepSchema>;

/**
 * Where the verification stands, as the merchant sees it:
 *  - `none`     no verification was started (not required, or not yet submitted);
 *  - `sent`     the e-mail went out and the link is still valid;
 *  - `opened`   the link was opened, the recording is not finished;
 *  - `expired`  the link is no longer valid and nothing was recorded (a new e-mail is needed);
 *  - `recorded` the video is stored and waits for (or has passed) the staff's review.
 */
export const FaceStatusSchema = z.enum(['none', 'sent', 'opened', 'expired', 'recorded']);
export type FaceStatus = z.infer<typeof FaceStatusSchema>;

export const FaceStateSchema = z.object({
  /** True for Brazilian applications while the feature is switched on: staff cannot approve before a recording exists. */
  required: z.boolean(),
  status: FaceStatusSchema,
  /** The address the e-mail goes to, partly hidden: "a•••@gmail.com". Null before anything was sent. */
  emailMasked: z.string().nullable(),
  sentAt: IsoDate.nullable(),
  /** When the current link stops working. */
  expiresAt: IsoDate.nullable(),
  recordedAt: IsoDate.nullable(),
  /** When a new e-mail may be requested (cooldown); null = now. */
  resendAvailableAt: IsoDate.nullable(),
});
export type FaceState = z.infer<typeof FaceStateSchema>;

/** What a merchant who does not need it (or an account of another country) is told. */
export const FACE_NOT_REQUIRED: FaceState = {
  required: false,
  status: 'none',
  emailMasked: null,
  sentAt: null,
  expiresAt: null,
  recordedAt: null,
  resendAvailableAt: null,
};

// ── the public capture page (the link in the e-mail: /face#<token>) ──────────────────────────────────────────────────
/** The link in the e-mail is `${APP_ORIGIN}/face#<token>`. The token travels in the `x-face-token` header (never in a URL the server logs). 43 characters of base64url = 256 bits. */
export const FACE_TOKEN_HEADER = 'x-face-token';
export const FACE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** The page's own proof of what it recorded, sent in the `x-face-meta` header as JSON (at most 600 characters). */
export const FACE_META_HEADER = 'x-face-meta';

/** The answer to opening the link: only what the page needs to guide the person. Nothing about the account. */
export const FaceSessionSchema = z.object({
  expiresAt: IsoDate,
  steps: z.array(FaceStepSchema),
  stepSeconds: z.number().int(),
  maxVideoBytes: z.number().int(),
  maxDurationSeconds: z.number().int(),
  mimeTypes: z.array(z.string()),
  /** True once the person has already sent the recording through this link (the page then just says it is done). */
  recorded: z.boolean(),
});
export type FaceSessionDto = z.infer<typeof FaceSessionSchema>;

/**
 * What the page says about the recording. Offsets are milliseconds from the start of the video. `consent` must be true: the person saw the notice
 * about the use of their face image before the camera started.
 */
export const FaceMetaSchema = z
  .object({
    consent: z.literal(true),
    durationMs: z
      .number()
      .int()
      .min(1_000)
      .max(FACE_LIMITS.maxDurationSeconds * 1000),
    steps: z
      .array(
        z
          .object({
            step: FaceStepSchema,
            startMs: z
              .number()
              .int()
              .min(0)
              .max(FACE_LIMITS.maxDurationSeconds * 1000),
            endMs: z
              .number()
              .int()
              .min(0)
              .max(FACE_LIMITS.maxDurationSeconds * 1000),
          })
          .strict()
          .refine((s) => s.endMs > s.startMs, 'A step ends after it starts'),
      )
      .length(FACE_STEPS.length),
  })
  .strict()
  .refine((m) => m.steps.every((s, i) => s.step === FACE_STEPS[i]), { message: 'The steps are not in the expected order' });
export type FaceMeta = z.infer<typeof FaceMetaSchema>;

// ── staff ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const AdminFaceSchema = z.object({
  /** False for accounts of other countries (nothing to show). */
  required: z.boolean(),
  status: FaceStatusSchema,
  emailMasked: z.string().nullable(),
  sentAt: IsoDate.nullable(),
  openedAt: IsoDate.nullable(),
  recordedAt: IsoDate.nullable(),
  expiresAt: IsoDate.nullable(),
  /** How many e-mails were sent for this application (a high number is a signal in itself). */
  sends: z.number().int(),
  video: z
    .object({
      mime: z.string(),
      sizeBytes: z.number().int(),
      durationMs: z.number().int(),
      /** When, in the video, each movement was asked for: lets the reviewer jump to it. */
      steps: z.array(z.object({ step: FaceStepSchema, startMs: z.number().int(), endMs: z.number().int() })),
    })
    .nullable(),
});
export type AdminFaceDto = z.infer<typeof AdminFaceSchema>;

/** The state of an account with no verification to show (what the console reads when the feature is off or the account is of another country). */
export const ADMIN_FACE_NONE: AdminFaceDto = {
  required: false,
  status: 'none',
  emailMasked: null,
  sentAt: null,
  openedAt: null,
  recordedAt: null,
  expiresAt: null,
  sends: 0,
  video: null,
};

/**
 * A re-verification of an approved account (ADR-0036): money cannot leave the account since `since`, because the staff member named `by` asked for a new
 * recording. It ends when the person records it or staff cancel. The staff member's NAME, never an id the reader cannot place.
 */
export const AdminFaceHoldSchema = z.object({ since: IsoDate, by: z.string() });
export type AdminFaceHoldDto = z.infer<typeof AdminFaceHoldSchema>;

/** What the three re-verification actions answer: the hold as it is now (`null` after a cancel) and the verification's state. */
export const AdminFaceRecheckSchema = z.object({ hold: AdminFaceHoldSchema.nullable(), face: AdminFaceSchema });
export type AdminFaceRecheckDto = z.infer<typeof AdminFaceRecheckSchema>;
