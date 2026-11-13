import type { DocSection } from './model';

/** Interactive tools of the documentation. They are not part of the API reference, so the AI kit leaves them out. */
export const toolsSections = (): DocSection[] => [
  {
    id: 'use-with-ai',
    title: 'Use with AI',
    lead: 'Hand an AI assistant the whole integration guide: one document with the instructions and the complete API reference.',
    llm: false,
    blocks: [{ t: 'ai' }],
  },
];
