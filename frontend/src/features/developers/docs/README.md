# Developers > Documentation

The Documentation tab and the AI integration kit share ONE source of truth: the typed data in `content/`.

- `content/` is pure data and pure functions (no React): `model.ts` (types), `start.ts` / `sessions.ts` / `operate.ts` / `tools.ts` (sections), `cards.ts` / `mbway.ts` / `pix.ts` (one guide per way to be paid), `choose.ts` ("What do you want to accept?": regions and options, read by `Chooser.tsx`, the search and the AI kit), `tree.ts` (groups >
  topics > sub-sections; `SECTION_SOURCES` + `GROUPS` are the two registration points), `examples.ts` (requests, responses, scripts), `requests.ts` (renders a request as
  cURL / Node.js / Python / PHP / Go), `builders.ts` (the request builder forms), `llm.ts` (Markdown export), `text.ts` (search). See `docs/developer-portal.md`.
- Text uses a small Markdown subset (`code`, `**bold**`, `[label](#section)`); `Inline.tsx` turns it into React elements. Nothing is ever rendered as HTML.
- Components (`DocsPanel`, `DocsNav`, `Toc`, `CodePanel`, `SearchResults`, `Render`, `Builder`, `UseWithAi`, `blocks`) only present that data. To change a fact, change it in `content/` once: the tab, the
  downloadable `cashew-llm.md` and the static files all follow.
- Every sample uses the placeholder `YOUR_SECRET_KEY`. The builder has no field for a secret and never sends requests: secret keys must never live in a browser.
- Keep facts in sync with `backend/src/modules/checkout/*` and `docs/api.md` (a test compares the endpoints and error codes of `docs/api.md` with the export).

## Organisation (what to process, then how to call it)

Groups, in order: **Get started** (with the chooser "What do you want to accept?") · **Cards** · **Local payments** (MB WAY · Portugal · EUR, Pix · Brazil · BRL) · **Payments API** · Account · Webhooks · Testing · Results & reliability · Launch · Tools.
A person picks the method first (chooser, search by name, country, currency, state or error code, or the nav) and lands on its guide; the API reference topics are shared by every method. Topic ids never change (old links keep working).
A new way to be paid = a guide file in `content/`, one option in `choose.ts`, its examples in `examples.ts`, an entry in `SECTION_SOURCES` and `GROUPS`, then `npm run docs:llm` and the Portuguese texts.

## Layout (an API reference)

Search on top; then **navigation | text | code panel**.

- **Navigation** (`DocsNav`): groups > topics. A topic that documents an endpoint carries its method as a badge (`POST` / `GET` / `PUT` / `DELETE`: colour AND the word). The badge is the link's
  _description_, not part of its name. Sub-sections are not listed here: they are the compact "On this page" line (`Toc`) under the subtitle.
- **Text** (`TopicView`): the group as an orange eyebrow, the title, a one-sentence subtitle, then for an endpoint `METHOD  /path  [copy]` with the headers as chips (`headers` /
  `optionalHeaders` of the `endpoint` block), notes (`callout`: neutral = information, light orange = required / easy to get wrong, red, green) and tables. A request table with required fields
  gets one "Required: …" note above it.
- **Code panel** (`CodePanel`, from `PANEL_MIN_WIDTH` = 1400 px): a sticky dark column with the request (language tabs, copy, a selector when the topic has several examples) and the response
  below it. What goes in it is derived from the topic's blocks by `content/panel.ts` (`buildPanel`): every `request`, `samples` and `code` block is a _request_ entry, every `response` block a
  _response_ entry. The text then shows a small pointer ("Show in the code panel: …") where the block was, and the panel follows the section being read (scroll-spy) or the pointer you click.
  A `request` block with `panelOnly: true` exists only for the panel (the request builder already shows that call inline).
- Below `PANEL_MIN_WIDTH` there is no panel: the very same blocks are rendered inline in the text, as before. Below 1000 px the navigation folds into "Browse topics".
- Code is coloured by `highlight.tsx`, a tiny tokenizer that only splits text: every token is a React text node (never HTML) and the tokens always join back to the exact input, so what is
  copied is what is shown (a vitest checks this for every sample of every topic).

## Languages (English and Brazilian Portuguese, ADR-0028)

The content stays English, typed data. Only its PROSE is translated, **at render time**, by its English text:

- `tr.ts`: `tr(prose)` for the typed data and `t('literal')` for the interface of the tab. Both ask the documentation catalogue first (`src/i18n/pt-BR/docs/`), then the
  app's, so generic words ("Response", "Description", "Get started") keep the documentation's own wording. `Inline` is the translation point of every paragraph, list item, table cell and note.
- `content/i18n.ts`: `collectDocsText()` lists every prose string of the content, the request builders (and their validation messages), the flow diagrams and the test cards;
  `isProse()` decides what is prose. **Code, paths, headers, parameter names, event names, error codes, enum values and anything in a `code span` are never prose.**
- `src/i18n/pt-BR/docs/content.ts` holds the translations (keys = the English text, in reading order), `chrome.ts` the interface of the tab. `DocsPanel` loads them with
  `loadDocs()` when the tab opens (a chunk of its own; English loads nothing) and waits for them, so nothing flashes in English.
- `docs.i18n.test.tsx` keeps it honest: every prose string has an entry; none is left over; **no translation can change a code span, a link target, a `{placeholder}`, a number or a bold mark of its English**;
  every topic is rendered in Portuguese and its code, endpoints, headers, links and anchors are compared with the English render; search finds Portuguese words and API terms; the AI export stays English.
- **Adding or changing English text** in `content/`: its entry in `pt-BR/docs/content.ts` must change with it (the test names what is missing or unused). Anchors (`#parameters`) and `?doc=` ids never depend on the language.
- Search looks at what the reader sees AND at the English text, so an API term or an English word still finds the topic in Portuguese.
- `llms.txt`, `llms-full.txt` and the "Download as Markdown" export are always English.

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
