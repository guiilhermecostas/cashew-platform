# Developers > Documentation

The Documentation tab and the AI integration kit share ONE source of truth: the typed data in `content/`.

- `content/` is pure data and pure functions (no React): `model.ts` (types), `start.ts` / `sessions.ts` / `operate.ts` / `tools.ts` (sections), `tree.ts` (groups >
  topics > sub-sections; `SECTION_SOURCES` + `GROUPS` are the two registration points), `examples.ts` (requests, responses, scripts), `requests.ts` (renders a request as
  cURL / Node.js / Python / PHP / Go), `builders.ts` (the request builder forms), `llm.ts` (Markdown export), `text.ts` (search). See `docs/developer-portal.md`.
- Text uses a small Markdown subset (`code`, `**bold**`, `[label](#section)`); `Inline.tsx` turns it into React elements. Nothing is ever rendered as HTML.
- Components (`DocsPanel`, `DocsNav`, `Toc`, `SearchResults`, `Render`, `Builder`, `UseWithAi`, `blocks`) only present that data. To change a fact, change it in `content/` once: the tab, the
  downloadable `cashew-llm.md` and the static files all follow.
- Every sample uses the placeholder `YOUR_SECRET_KEY`. The builder has no field for a secret and never sends requests: secret keys must never live in a browser.
- Keep facts in sync with `backend/src/modules/checkout/*` and `docs/api.md` (a test compares the endpoints and error codes of `docs/api.md` with the export).

## LLM files

`/llms.txt` (short index, [llms.txt convention](https://llmstxt.org)) and `/llms-full.txt` (the full guide, the same document the tab downloads as `cashew-llm.md`) are
generated into `frontend/public/`:

```bash
npm run docs:llm -w @cashew/frontend
```

A vitest fails when the committed files are out of date. Commit the regenerated files with any change to `content/`.

## White-label rule

Merchants integrate with Cash.ew ONLY. Nothing in `content/`, the generated files or the rendered tab may name the card processor behind Cash.ew or expose
provider-shaped tokens (no provider names, publishable keys, client secrets, `pi_…` ids, `gateway` fields). `src/test/whitelabel.test.tsx` enforces this on the
typed data, every generated document and the rendered pages; keep it green when adding copy.
