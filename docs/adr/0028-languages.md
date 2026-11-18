# ADR-0028 — Languages of the web app (English and Brazilian Portuguese)

**Status:** Accepted

**Context.** The platform is global: besides currencies, the navigation must speak the merchant's language, without making the app heavier. The first
additional language is Brazilian Portuguese (pt-BR); more will follow, possibly through a translation service. The documentation tab mixes prose, which must be
translated, with API terms (endpoints, fields, events, headers, error codes, code), which must never change.

**Decision.**

- **English is the source; other languages are catalogues keyed by the English text** (`frontend/src/i18n/`). The code reads as it always did (`t('Create payment')`),
  a missing translation shows English (never a blank or a key), and English costs nothing: no catalogue, no extra chunk. A catalogue is a plain TypeScript
  object per area (`pt-BR/payments.ts`…) merged into one chunk per language (`app`) plus one for the documentation (`docs`): a person pays for their language
  once, the others pay nothing. A hover on the language menu prefetches the chunk; switching loads the catalogue first and then re-creates the screen in one render
  (no mix of two languages, no flash). The first paint of a returning pt-BR visitor waits for the small chunk.
- **A tiny runtime instead of a library** (≈1.4 kB, entry chunk 39 → 40.4 kB; the budget of 42 kB holds): `t`, `tn` (Intl.PluralRules), `tc` (context), `rich`
  (markup comes from the CODE, never from the text), `msg` (marks a label for extraction). Values are interpolated as TEXT; nothing in a value or in a catalogue
  entry is ever interpreted as HTML (a test renders hostile values and entries). The language is module state set by the provider; the tree is keyed by it, so
  components call `t()` directly (no hook) and none can keep showing the old language.
- **Choice and detection.** The saved choice (`localStorage` key `cw_lang`, validated against the allow-list; a tampered value is ignored), else the browser's
  language (`pt*` → pt-BR), else English. `<html lang>` follows. The language menu is a chip with the current language **beside the person** in the account
  menu ("EN"), and a compact picker on pages without that menu (sign-in, invitations, hosted checkout).
- **Formats follow the language** (`lib/format.ts`): English keeps exactly the formats it had; pt-BR uses Intl (`US$ 1.234,56`, `16 de nov. de 2026`, `há 2 horas`).
  Country names come from `Intl.DisplayNames`.
- **Server text.** The API keeps answering in English with stable `code`s. `ApiError` translates the message and the field messages where it is created
  (`tServer`: exact match, or a pattern with `{placeholders}`), so no call site changes and an unknown message stays as the server wrote it.
- **The documentation translates prose only.** Endpoints, JSON fields, headers, event names, error codes, enum values and code never change: they live in code spans
  and code blocks, which are not translated, and a test checks that the code spans of every translated paragraph equal those of its English.
- **A guard in CI** (`npm run i18n:check`, `frontend/scripts/i18n-check.ts`) extracts every text from the source with the TypeScript compiler and fails on a missing
  or unused entry, differing `{placeholders}` or `<tags>`, a wrong number of plural forms, or a text built at run time (which cannot be extracted).

**The staff console is translatable too** (added later, same switch in its account menu): its texts are in a catalogue of their own, `i18n/<code>/admin/*.ts`, a separate chunk fetched only on `/admin` (merchants never download it); the staff API's error messages are in `messages.ts` like the merchant ones.

**Out of scope (for now).** The legal documents (Terms, Privacy: translation needs legal review), e-mails sent by the
server (they need the person's language stored and a catalogue on the server: next step), `llms.txt`.

**Consequences.** Adding a language = a folder of catalogues, a row in `locales.ts`, a loader in `catalogs.ts`. A new text in the code needs its entry in each
catalogue or CI fails. Changing an English text means updating its entries.
