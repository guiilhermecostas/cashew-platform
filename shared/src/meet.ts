import { z } from 'zod';
import { IsoDate } from './common.js';

/**
 * Meet: video meetings between members of the staff console and the platform users they invite (ADR-0038, ADR-0039).
 *
 * The audio and the video go straight from person to person (WebRTC, encrypted end to end between the browsers: the server never sees them). The server only
 * keeps the list of who is in which meeting and passes the small connection messages ("signals") from one person to another. This file is the contract the
 * server and the web app share: the limits, the shapes of every message and the spelling of a meeting code.
 */

export const MEET_LIMITS = {
  /**
   * A call is a mesh (everybody sends to everybody): the upload and the encoding of every sender grow with the number of people, so this is the limit of one
   * laptop, not of the server. Ten works when only a few people send (the host can lock everybody else's microphone, camera and screen); for a big
   * audience of speakers a media server would be needed.
   */
  maxParticipants: 10,
  titleMax: 60,
  /** Meetings that can exist at the same time on the server, and how many one member may have open. */
  maxRooms: 40,
  maxRoomsPerMember: 3,
  /** A meeting is closed this long after it was created, whatever happens. */
  roomMaxHours: 12,
  /** An empty meeting stays open this long (somebody who reloads the page comes back to the same meeting), then it is closed. */
  emptyGraceSeconds: 120,
  /** A person who joined but never opened the event stream is removed after this long. */
  unattachedGraceSeconds: 30,
  /** A dropped event stream may come back within this time (the page re-connects by itself) without losing what was sent in between. */
  reconnectGraceSeconds: 20,
  /** The page tells the server it is still there this often (it also keeps the staff session from idling out during a call). */
  heartbeatSeconds: 25,
  /** The server writes a comment line this often on every stream, so proxies do not close an idle one. */
  keepAliveSeconds: 15,
  /** Messages in one POST, and the biggest piece of a message. */
  maxSignalBatch: 24,
  sdpMax: 30_000,
  candidateMax: 1_000,
  /** Events kept for a person who is not connected right now (replayed when the stream comes back); beyond it the oldest are dropped. */
  outboxMax: 300,
  /** Chat: the longest message, how many the latest ones a newcomer sees, and the burst one person may send (so many in so many seconds). */
  chatMax: 1_000,
  chatHistory: 100,
  chatBurst: 6,
  chatBurstSeconds: 8,
  /** People named in one invitation. */
  maxInvitesPerRequest: 50,
  /**
   * Files shared in the chat (ADR-0043): the biggest one, how many and how many bytes one meeting may hold (they are deleted when the meeting ends), and the
   * burst one person may send. The name is shortened to `fileNameMax` characters.
   */
  fileMaxBytes: 50 * 1024 * 1024,
  filesPerRoom: 30,
  fileBytesPerRoom: 250 * 1024 * 1024,
  fileBurst: 3,
  fileBurstSeconds: 60,
  fileNameMax: 100,
} as const;

/**
 * What may be shared in a meeting, by the extension of the name: documents, spreadsheets, presentations, text, pictures, videos and archives (zip, 7z, rar).
 * The server also checks that the content IS that kind of file (the first bytes), whatever the browser says it is. Nothing that runs (programs, scripts,
 * pages, installers) and nothing that is a page in disguise (svg, html). An archive is never opened here: it is stored encrypted and only handed back as a
 * download (ADR-0043, amended by ADR-0047).
 */
export const MEET_FILE_TYPES = [
  'pdf',
  'txt',
  'csv',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  // pictures
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
  'avif',
  // videos
  'mp4',
  'm4v',
  'mov',
  '3gp',
  'webm',
  'mkv',
  'avi',
  'mpg',
  'mpeg',
  // archives
  'zip',
  '7z',
  'rar',
] as const;
export type MeetFileType = (typeof MEET_FILE_TYPES)[number];
export const meetFileType = (name: string): MeetFileType | null => {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return name.includes('.') && (MEET_FILE_TYPES as readonly string[]).includes(ext) ? (ext as MeetFileType) : null;
};

/** What a person can be stopped from doing in a meeting: speaking, showing the camera, sharing the screen, writing in the chat. */
export const MEET_CAPS = ['audio', 'video', 'screen', 'chat'] as const;
export const MeetCapSchema = z.enum(MEET_CAPS);
export type MeetCap = z.infer<typeof MeetCapSchema>;

/** Who is who: a member of the console (`staff`) or a platform user invited to the meeting (`guest`, who sees nothing but the meeting). */
export const MEET_KINDS = ['staff', 'guest'] as const;
export const MeetKindSchema = z.enum(MEET_KINDS);
export type MeetKind = z.infer<typeof MeetKindSchema>;

// ── the code of a meeting ───────────────────────────────────────────────────
/** 16 characters out of 31 (no 0/1/i/l/o): about 79 bits. Whoever has the code can join (only staff can, and only while the meeting is open). */
export const MEET_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const GROUP = '[a-hj-km-np-z2-9]{4}';
export const MEET_CODE_PATTERN = new RegExp(`^${GROUP}(-${GROUP}){3}$`);
export const MeetCodeSchema = z.string().regex(MEET_CODE_PATTERN, 'This is not a meeting code');

/**
 * Whatever a person pastes (the code with or without dashes, in capitals, with spaces, or the whole link) -> a code, or null. Never throws.
 * The link carries the code after a `#`, so it is never sent to a server by the browser.
 */
export function parseMeetCode(input: string): string | null {
  const raw = input.trim();
  const hash = raw.lastIndexOf('#');
  const body = (hash >= 0 ? raw.slice(hash + 1) : raw).toLowerCase().replace(/[\s-]/g, '');
  if (body.length !== 16 || !/^[a-hj-km-np-z2-9]+$/.test(body)) return null;
  return `${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}-${body.slice(12)}`;
}

// ── requests ────────────────────────────────────────────────────────────────
// eslint-disable-next-line no-control-regex
const noControl = (v: string) => !/[\u0000-\u001f\u007f\u2028\u2029]/.test(v);

export const MeetCreateSchema = z
  .object({
    /** Optional: what the meeting is about. */
    title: z.string().trim().max(MEET_LIMITS.titleMax).refine(noControl, 'Invalid characters').default(''),
    /** `true` = every member of the team sees it on the Meet page and can join without the code. */
    listed: z.boolean().default(false),
  })
  .strict();
export type MeetCreateRequest = z.infer<typeof MeetCreateSchema>;

export const MeetJoinSchema = z.object({ code: MeetCodeSchema }).strict();
export type MeetJoinRequest = z.infer<typeof MeetJoinSchema>;

/** What the others see of a person: whether the microphone and the camera are on, and whether the screen is shared. Cosmetic: the media decides what is really sent. */
export const MeetStateSchema = z.object({ audio: z.boolean(), video: z.boolean(), screen: z.boolean() }).strict();
export type MeetState = z.infer<typeof MeetStateSchema>;

/** One piece of the WebRTC handshake. The server relays it as it is and never reads the session description. */
export const MeetSignalSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('description'),
      type: z.enum(['offer', 'answer']),
      sdp: z.string().min(1).max(MEET_LIMITS.sdpMax),
    })
    .strict(),
  z
    .object({
      kind: z.literal('candidate'),
      /** An empty string is the end of the candidates. */
      candidate: z.string().max(MEET_LIMITS.candidateMax),
      sdpMid: z.string().max(64).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(255).nullable().optional(),
      usernameFragment: z.string().max(256).nullable().optional(),
    })
    .strict(),
]);
export type MeetSignal = z.infer<typeof MeetSignalSchema>;

export const MeetPeerId = z.string().regex(/^[a-f0-9]{32}$/);
export const MeetSignalBatchSchema = z
  .object({
    messages: z
      .array(z.object({ to: MeetPeerId, signal: MeetSignalSchema }).strict())
      .min(1)
      .max(MEET_LIMITS.maxSignalBatch),
  })
  .strict();
export type MeetSignalBatch = z.infer<typeof MeetSignalBatchSchema>;

// ── answers ─────────────────────────────────────────────────────────────────
export const MeetRoomSchema = z.object({
  code: MeetCodeSchema,
  title: z.string(),
  listed: z.boolean(),
  createdAt: IsoDate,
  /** The name of whoever started the meeting. */
  host: z.string(),
  participants: z.number().int().min(0),
  /** Who is in it (names only), for the list of open meetings. */
  names: z.array(z.string()).max(MEET_LIMITS.maxParticipants),
  full: z.boolean(),
});
export type MeetRoomDto = z.infer<typeof MeetRoomSchema>;
export const MeetRoomListSchema = z.object({ data: z.array(MeetRoomSchema) });

export const MeetPeerSchema = z.object({
  peerId: MeetPeerId,
  name: z.string(),
  kind: MeetKindSchema,
  /** Holds full access to the console: may lock others, invite and end the meeting. Never locked itself. */
  moderator: z.boolean(),
  /** May share files in the chat: an administrator always, anybody else only while an administrator allows it. */
  canUpload: z.boolean(),
  state: MeetStateSchema,
});
export type MeetPeerDto = z.infer<typeof MeetPeerSchema>;

/**
 * What is locked: for everybody (`all`) and for single people (`peers`, by their place in the call). Only a moderator changes it, and a locked person cannot
 * undo it: only a moderator can. Moderators themselves are never locked.
 */
export const MeetLocksSchema = z.object({
  all: z.array(MeetCapSchema).max(MEET_CAPS.length),
  peers: z.record(MeetPeerId, z.array(MeetCapSchema).max(MEET_CAPS.length)),
});
export type MeetLocks = z.infer<typeof MeetLocksSchema>;
export const NO_LOCKS: MeetLocks = { all: [], peers: {} };

/** Lock or unlock `caps` for everybody (`target: 'all'`) or for one person. */
export const MeetLockSchema = z
  .object({
    target: z.union([z.literal('all'), MeetPeerId]),
    caps: z.array(MeetCapSchema).min(1).max(MEET_CAPS.length),
    locked: z.boolean(),
  })
  .strict();
export type MeetLockRequest = z.infer<typeof MeetLockSchema>;

/** An administrator allows (or stops) one person sharing files. Administrators always can. */
export const MeetUploaderSchema = z.object({ target: MeetPeerId, allowed: z.boolean() }).strict();
export type MeetUploaderRequest = z.infer<typeof MeetUploaderSchema>;

// A message is one line of plain text: no control characters (a new line included), whatever else a person pastes.
export const MeetChatSendSchema = z
  .object({ text: z.string().trim().min(1, 'Write a message').max(MEET_LIMITS.chatMax).refine(noControl, 'Invalid characters') })
  .strict();
export type MeetChatSend = z.infer<typeof MeetChatSendSchema>;
/** A file shared in the chat: only what is needed to show and fetch it (the content is fetched from `GET …/files/:id`). */
export const MeetFileId = z.string().regex(/^[a-f0-9]{32}$/);
export const MeetFileSchema = z.object({
  id: MeetFileId,
  /** The name as it is offered for saving: no path, no control characters, at most `fileNameMax` characters. */
  name: z.string().min(1).max(MEET_LIMITS.fileNameMax),
  size: z.number().int().min(1).max(MEET_LIMITS.fileMaxBytes),
});
export type MeetFileDto = z.infer<typeof MeetFileSchema>;
export const MeetChatMessageSchema = z.object({
  id: z.number().int().min(1),
  from: MeetPeerId,
  name: z.string(),
  /** Empty for a message that only carries a file. */
  text: z.string().max(MEET_LIMITS.chatMax),
  at: IsoDate,
  /** Set when the message is a shared file. */
  file: MeetFileSchema.nullable(),
});
export type MeetChatMessage = z.infer<typeof MeetChatMessageSchema>;

/** Inviting platform users to a meeting: named people (they get an e-mail) or everybody (they get a notice in their dashboard). */
export const MeetUserId = z.string().regex(/^usr_[A-Za-z0-9_-]{10,40}$/);
export const MeetInviteSchema = z.union([
  z.object({ all: z.literal(true) }).strict(),
  z.object({ userIds: z.array(MeetUserId).min(1).max(MEET_LIMITS.maxInvitesPerRequest) }).strict(),
]);
export type MeetInviteRequest = z.infer<typeof MeetInviteSchema>;
export const MeetInvitedSchema = z.object({ all: z.boolean(), invited: z.number().int().min(0), emailed: z.number().int().min(0) });
export type MeetInvitedDto = z.infer<typeof MeetInvitedSchema>;

export const MeetInviteeSchema = z.object({ userId: MeetUserId, name: z.string(), email: z.string() });
export type MeetInviteeDto = z.infer<typeof MeetInviteeSchema>;
export const MeetInviteeListSchema = z.object({ data: z.array(MeetInviteeSchema).max(20) });
export const MeetInviteeQuerySchema = z.object({ q: z.string().trim().min(2).max(80).refine(noControl, 'Invalid characters') }).strict();

/** The meetings a platform user was invited to (a guest sees nothing else). */
export const MeetInvitationSchema = z.object({ code: MeetCodeSchema, title: z.string(), host: z.string(), createdAt: IsoDate });
export const MeetInvitationListSchema = z.object({ data: z.array(MeetInvitationSchema) });
export type MeetInvitationDto = z.infer<typeof MeetInvitationSchema>;

export const MeetIceServerSchema = z.object({
  urls: z.array(z.string()).min(1).max(8),
  username: z.string().optional(),
  credential: z.string().optional(),
});
export type MeetIceServerDto = z.infer<typeof MeetIceServerSchema>;

/** The answer to "join": who you are in the call, who is already in it and how to reach them. The call itself starts when the event stream opens. */
export const MeetJoinedSchema = z.object({
  peerId: MeetPeerId,
  room: MeetRoomSchema,
  /** The people who were already in the meeting: the newcomer calls each of them. */
  peers: z.array(MeetPeerSchema).max(MEET_LIMITS.maxParticipants),
  /** `true` for whoever started the meeting (and may end it for everybody). */
  host: z.boolean(),
  /** Who you are in the call. */
  self: z.object({ kind: MeetKindSchema, moderator: z.boolean(), canUpload: z.boolean() }),
  locks: MeetLocksSchema,
  /** The latest chat messages, oldest first. */
  chat: z.array(MeetChatMessageSchema).max(MEET_LIMITS.chatHistory),
  iceServers: z.array(MeetIceServerSchema),
});
export type MeetJoinedDto = z.infer<typeof MeetJoinedSchema>;

export const MeetOkSchema = z.object({ ok: z.literal(true) });

// ── what the event stream carries (the `event:` name and the JSON of `data:`) ─
export const MEET_EVENTS = ['peer_joined', 'peer_left', 'peer_state', 'peer_files', 'signal', 'locks', 'chat', 'closed'] as const;
export type MeetEventName = (typeof MEET_EVENTS)[number];

/** Why the stream was closed by the server. */
export const MEET_CLOSE_REASONS = ['ended', 'expired', 'replaced', 'session_ended', 'server_stopping', 'removed'] as const;
export type MeetCloseReason = (typeof MEET_CLOSE_REASONS)[number];

export type MeetEvent =
  | { event: 'peer_joined'; data: { peer: MeetPeerDto } }
  | { event: 'peer_left'; data: { peerId: string } }
  | { event: 'peer_state'; data: { peerId: string; state: MeetState } }
  | { event: 'peer_files'; data: { peerId: string; canUpload: boolean } }
  | { event: 'signal'; data: { from: string; signal: MeetSignal } }
  | { event: 'locks'; data: { locks: MeetLocks } }
  | { event: 'chat'; data: { message: MeetChatMessage } }
  | { event: 'closed'; data: { reason: MeetCloseReason } };

/** What the browser reads out of a stream frame: validated, so a wrong shape is dropped instead of reaching the call. */
export const MeetEventSchemas = {
  peer_joined: z.object({ peer: MeetPeerSchema }),
  peer_left: z.object({ peerId: MeetPeerId }),
  peer_state: z.object({ peerId: MeetPeerId, state: MeetStateSchema }),
  peer_files: z.object({ peerId: MeetPeerId, canUpload: z.boolean() }),
  signal: z.object({ from: MeetPeerId, signal: MeetSignalSchema }),
  locks: z.object({ locks: MeetLocksSchema }),
  chat: z.object({ message: MeetChatMessageSchema }),
  closed: z.object({ reason: z.enum(MEET_CLOSE_REASONS) }),
} as const;
