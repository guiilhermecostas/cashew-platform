# ADR-0033 — The language of a first-time visitor is chosen by the country of their connection

**Status:** Accepted

**Context.** The front door of the site (`/` and `/welcome`) started in the language of the browser. The product owner wants a visitor in Brazil to see Portuguese and a visitor in
any other country to see English, whatever their browser says. The address of a visitor is personal data, the content security policy only allows the app's own origin
(`connect-src 'self'`), and a wrong guess must never lock somebody into a language they cannot read.

**Decision.**

- **One rule, in one place** (`shared/src/geo-locale.ts`): Brazil → `pt-BR`; any other known country → `en`; no country → nothing (`null`), and the web app then uses the browser's language as before.
  The server answers, the web app asks and the tests check with the same functions. Portugal is "another country": it gets English until the person chooses (the language menu is on every page).
- **The server works the country out, from two sources, in this order** (`backend/src/modules/geo/locale.ts`): (1) the country header the platform in front of the app adds (`GEO_COUNTRY_HEADER`,
  `cf-ipcountry` by default; `XX` and `T1` mean "unknown" and are ignored); (2) its OWN table of the address blocks the registry LACNIC lists for Brazil (`lib/geo/br-ranges.generated.ts`,
  read for the client address Fastify derives from `TRUST_PROXY`). Nothing is sent to a third party: no lookup service sees an address, the CSP does not change, no dependency is added.
- **`GET /api/geo/locale`**: public, no session, no cookie, rate limited per address, `no-store`. The answer is `{ "locale": "pt-BR" | "en" | null }` and nothing else (no country, no address).
  The address is read to answer and is not stored, not logged and not returned; the debug log names only the source of the answer.
- **When the web app asks** (`frontend/src/i18n/geoLocale.ts`): only on `/` and `/welcome`, only when the person has not chosen a language (the choice saved by the language menu always wins) and
  this tab has not asked yet. The answer is kept in `sessionStorage` for the tab: a suggestion, never a saved choice, and nothing outlives the tab. The first screen waits at most 1.2 s; any failure
  (slow, offline, an error, an unexpected answer) starts the app in the browser's language, exactly as before.
- **The table** is data, not code: `npm run geo:update` downloads the registry's public statistics file over https, keeps the Brazilian allocations, checks the result (size, known addresses in and out
  of Brazil, a clean round trip) and only then rewrites the file. See `docs/geo-locale.md`.

**Consequences.** (+) the right language at the first screen without a request to anybody else, without cookies and without touching the privacy policy's data list; deterministic and testable offline;
the behaviour degrades to the old one. (−) the country is the one the registry recorded for the address block: right for almost every ordinary connection, wrong for some (a VPN, a company network
registered abroad, a Brazilian on a foreign mobile network): those people see the other language and change it with the menu. The table must be refreshed now and then (allocations change slowly).
(−) a Brazilian visitor whose browser is in English and whose address is outside Brazil also gets English: by design, the rule is the country.
