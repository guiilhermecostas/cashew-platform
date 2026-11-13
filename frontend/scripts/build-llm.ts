/**
 * Writes the static LLM files from the typed docs data (single source of truth):
 *   public/llms.txt       short index (llms.txt convention)
 *   public/llms-full.txt  the full self-contained Markdown guide (same document the Documentation tab downloads as cashew-llm.md)
 * Run: npm run docs:llm -w @cashew/frontend      (a vitest fails when the committed files are out of date)
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildLlmMarkdown, buildLlmsIndex } from '../src/features/developers/docs/content/llm';

const pub = (f: string) => fileURLToPath(new URL(`../public/${f}`, import.meta.url));
writeFileSync(pub('llms.txt'), buildLlmsIndex());
writeFileSync(pub('llms-full.txt'), buildLlmMarkdown());
console.log('wrote public/llms.txt and public/llms-full.txt');
