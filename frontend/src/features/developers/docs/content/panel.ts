import type { Block, HttpMethod, Sample } from './model';

/**
 * What the code panel (the dark column beside the text) shows for a topic. PURE DATA: it is derived from the topic's blocks, so the
 * panel, the inline code blocks on narrow screens, the search and the AI kit all read the same single source of truth.
 *
 * Every `request`, `samples` and `code` block becomes a REQUEST entry (an example to copy); every `response` block becomes a RESPONSE
 * entry. Each entry remembers the sub-section it sits in, so the panel can follow the section being read.
 */
export type RequestEntry =
  | { id: string; kind: 'request'; caption: string; sub: string | null; method: HttpMethod | null; sample: Sample }
  | { id: string; kind: 'script'; caption: string; sub: string | null; method: null; code: string; language: string };
export type ResponseEntry = { id: string; kind: 'response'; caption: string; sub: string | null; method: null; code: string };
export type PanelEntry = RequestEntry | ResponseEntry;

export interface PanelModel {
  /** Examples to send (language tabs when there are several languages). */
  requests: RequestEntry[];
  /** Example answers. */
  responses: ResponseEntry[];
  /** The entry a block turns into, or null when the block is not shown in the panel. */
  idOf: (b: Block) => string | null;
}

export const isPanelBlock = (b: Block): boolean => b.t === 'request' || b.t === 'samples' || b.t === 'code' || b.t === 'response';

export function buildPanel(blocks: readonly Block[], base: string): PanelModel {
  const requests: RequestEntry[] = [];
  const responses: ResponseEntry[] = [];
  const ids = new Map<Block, string>();
  let sub: string | null = null;
  let method: HttpMethod | null = null;
  for (const b of blocks) {
    if (b.t === 'sub') sub = b.id;
    else if (b.t === 'endpoint') method = b.method;
    else if (b.t === 'request' || b.t === 'samples') {
      const id = `req-${requests.length + 1}`;
      ids.set(b, id);
      requests.push({
        id,
        kind: 'request',
        caption: b.caption,
        sub,
        method: b.t === 'request' ? method : null,
        sample: b.t === 'request' ? b.sample(base) : b.sample,
      });
    } else if (b.t === 'code') {
      const id = `req-${requests.length + 1}`;
      ids.set(b, id);
      requests.push({ id, kind: 'script', caption: b.caption, sub, method: null, code: b.code, language: b.language ?? '' });
    } else if (b.t === 'response') {
      const id = `res-${responses.length + 1}`;
      ids.set(b, id);
      responses.push({
        id,
        kind: 'response',
        caption: b.caption,
        sub,
        method: null,
        code: typeof b.code === 'function' ? b.code(base) : b.code,
      });
    }
  }
  return { requests, responses, idOf: (b) => ids.get(b) ?? null };
}
