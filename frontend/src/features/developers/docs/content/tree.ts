import type { Block, DocSection, HttpMethod } from './model';
import { cardsSections } from './cards';
import { chooseSections } from './choose';
import { mbwaySections } from './mbway';
import { operateSections } from './operate';
import { pixSections } from './pix';
import { pixOutSections } from './pixout';
import { sessionSections } from './sessions';
import { startSections } from './start';
import { toolsSections } from './tools';
import { webhookSections } from './webhooks';

/**
 * The navigation tree of the documentation: groups > topics > sub-sections. Topics are the typed sections of start/sessions/operate/tools;
 * sub-sections come from their `sub` blocks. Pure data and pure functions: the Documentation tab, its search and the AI kit all read this.
 */
export interface DocSub {
  id: string;
  title: string;
}
export interface DocTopic extends DocSection {
  group: string;
  subs: DocSub[];
  /** Method of the first endpoint the topic documents (the badge in the navigation), or null for a topic that is not an API call. */
  method: HttpMethod | null;
}
export interface DocGroup {
  id: string;
  title: string;
  topics: DocTopic[];
}

/**
 * REGISTRATION 1 of 2: every content file that defines topics exports a function `(base) => DocSection[]`; list it here.
 * (To add a topic or a whole group: write the sections in a new file under content/, add that function to this list, then place the
 * topic ids in GROUPS below. A test fails if a section is defined but not placed in a group, or a group names an unknown topic.)
 */
export const SECTION_SOURCES: ReadonlyArray<(base: string) => DocSection[]> = [
  startSections,
  () => chooseSections(),
  () => sessionSections(),
  () => cardsSections(),
  () => mbwaySections(),
  () => pixSections(),
  () => pixOutSections(),
  operateSections,
  () => toolsSections(),
  () => webhookSections(),
];

/** REGISTRATION 2 of 2: groups and the order of their topics (by topic id). Add a topic to the right group here after writing its section. */
export const GROUPS: ReadonlyArray<{ id: string; title: string; topics: readonly string[] }> = [
  {
    id: 'get-started',
    title: 'Get started',
    topics: ['overview', 'accept', 'first-payment', 'authentication', 'quickstart', 'example-project'],
  },
  { id: 'cards', title: 'Cards', topics: ['cards'] },
  { id: 'local-payments', title: 'Local payments', topics: ['mbway', 'pix'] },
  { id: 'payments', title: 'Payments API', topics: ['create-payment', 'retrieve-payment', 'hosted-checkout', 'idempotency', 'refunds'] },
  { id: 'account', title: 'Account', topics: ['balance', 'pix-out'] },
  {
    id: 'merchant-webhooks',
    title: 'Webhooks',
    topics: [
      'webhooks-overview',
      'webhooks-setup',
      'webhooks-events',
      'webhooks-payloads',
      'webhooks-headers',
      'webhooks-verify',
      'webhooks-delivery',
      'webhooks-safely',
      'webhooks-testing',
      'webhooks-troubleshooting',
      'webhooks-security',
    ],
  },
  { id: 'testing', title: 'Testing', topics: ['test-mode', 'smoke-test'] },
  { id: 'reliability', title: 'Results & reliability', topics: ['webhooks', 'errors', 'rate-limits'] },
  { id: 'launch', title: 'Launch', topics: ['going-live'] },
  { id: 'tools', title: 'Tools', topics: ['use-with-ai'] },
];

/** Topic ids used by earlier versions of the page (old bookmarks and `#docs-…` links keep working). */
export const LEGACY_TOPIC_IDS: Readonly<Record<string, string>> = {
  create: 'create-payment',
  retrieve: 'retrieve-payment',
  integration: 'hosted-checkout',
  'go-live': 'going-live',
};

export const methodOf = (blocks: readonly Block[]): HttpMethod | null =>
  blocks.find((b): b is Extract<Block, { t: 'endpoint' }> => b.t === 'endpoint')?.method ?? null;

export const subsOf = (blocks: readonly Block[]): DocSub[] => blocks.flatMap((b) => (b.t === 'sub' ? [{ id: b.id, title: b.title }] : []));

/** The pieces of a topic: the blocks before the first sub-section, then each sub-section with its own blocks. */
export function splitTopic(blocks: readonly Block[]): { intro: Block[]; subs: Array<DocSub & { blocks: Block[] }> } {
  const intro: Block[] = [];
  const subs: Array<DocSub & { blocks: Block[] }> = [];
  for (const b of blocks) {
    if (b.t === 'sub') subs.push({ id: b.id, title: b.title, blocks: [] });
    else (subs.at(-1)?.blocks ?? intro).push(b);
  }
  return { intro, subs };
}

/** `base` is where the API is reachable from the reader. Throws when a group names a topic that does not exist (a test covers this). */
export function buildDocTree(base: string): DocGroup[] {
  const all = SECTION_SOURCES.flatMap((source) => source(base));
  return GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    topics: g.topics.map((id) => {
      const s = all.find((x) => x.id === id);
      if (!s) throw new Error(`Documentation group "${g.id}" names an unknown topic "${id}"`);
      return { ...s, group: g.id, subs: subsOf(s.blocks), method: methodOf(s.blocks) };
    }),
  }));
}

/** Every topic in reading order (the order of the tree). */
export const buildTopics = (base: string): DocTopic[] => buildDocTree(base).flatMap((g) => g.topics);

/** All sections in reading order: the flat view used by the AI kit and by the tests. */
export const buildSections = (base: string): DocSection[] => buildTopics(base);

/** Maps a `?doc=` value (possibly legacy, missing or unknown) to a real topic id; unknown values fall back to the first topic. */
export function resolveTopicId(raw: string | null | undefined, topics: readonly DocTopic[]): string {
  const id = raw ? (LEGACY_TOPIC_IDS[raw] ?? raw) : '';
  return topics.find((t) => t.id === id)?.id ?? topics[0]!.id;
}
