# Language by country (first visit)

Decision record: [ADR-0033](adr/0033-visitor-language-by-country.md). What a visitor sees: at the front door (`/` and `/welcome`) a first-time visitor in **Brazil** starts in Brazilian Portuguese, a visitor in
**any other country** starts in English, whatever the browser's language. **A language the person chose in the language menu always wins** (it is saved and no request is made), and the suggestion lasts
for the tab only.

## How it works

1. `frontend/src/main.tsx` calls `primeGeoLocale(pathname)` before the first render. On `/` and `/welcome`, with no saved choice and nothing cached for the tab, it calls `GET /api/geo/locale`
   (same origin, `credentials: 'omit'`, `cache: 'no-store'`, 1.2 s limit) and keeps a valid answer in `sessionStorage` (`cw_geo_lang`).
2. `initialLocale()` (`frontend/src/i18n/locales.ts`) then starts the app in: the saved choice, else the tab's suggestion, else the browser's language.
3. The server (`backend/src/modules/geo`) answers `{ "locale": "pt-BR" | "en" | null }`: first from the country header of the platform in front of the app (`GEO_COUNTRY_HEADER`, default `cf-ipcountry`,
   `off` to ignore headers), else from its own table of Brazilian address blocks for the client address Fastify derives from `TRUST_PROXY`. A private or unknown address, or a proxy that hides the country, gives
   `null` (the browser's language is used).

The rule itself (Brazil → `pt-BR`, other → `en`) is in `shared/src/geo-locale.ts` and nowhere else. To add the front door pages that ask, edit `GEO_ENTRY_PATHS` in `frontend/src/i18n/geoLocale.ts`.
The hosted checkout (`/pay/…`), the sign-in pages, the documentation and the consoles do **not** ask: a customer paying a merchant keeps the language of their browser.

## Privacy and security

- The address is read on the server to answer and is **not stored, not logged and not returned**; the answer carries no country and no address. No third party ever sees it; the CSP is unchanged.
- The endpoint is public but cheap and bounded: 120 requests a minute per address, no body, no query it reads, `no-store`, no cookie.
- The country header is only a hint: a visitor who forges it changes their own starting language and nothing else, so nothing depends on it being unforgeable. The client address comes from `TRUST_PROXY`
  (only the last hop is believed: a forged `X-Forwarded-For` cannot make a visitor Brazilian; tested).
- Nothing outlives the tab: the suggestion is in `sessionStorage`, never in `localStorage` or a cookie.

## The table of Brazilian address blocks

`backend/src/lib/geo/br-ranges.generated.ts` is **generated**; never edit it by hand. It holds the blocks the registry LACNIC lists for Brazil (IPv4: merged `[gap, count]` pairs; IPv6: `hex/length`
prefixes) and says where it comes from (`GEO_SOURCE`: registry, file, serial, date). To refresh it (a few times a year is plenty; allocations change slowly):

```sh
npm run geo:update      # downloads https://ftp.lacnic.net/pub/stats/lacnic/delegated-lacnic-latest, checks it, rewrites the file
git diff --stat         # review: the serial and the counts move a little
npm test -w @cashew/backend -- geo   # the lookup tests read the new table
```

The script refuses to write anything when the download fails, the file is truncated (far fewer blocks than Brazil has), a line of Brazil is malformed, or the new table gets known addresses wrong
(NIC.br's `200.160.2.3` must be Brazilian; Google's and Cloudflare's resolvers must not).

Limits to know: it is the country the registry recorded for the block, not where the person is. A VPN, a corporate network registered abroad or a Brazilian roaming on a foreign mobile network gets the other
language: they change it with the menu, and the choice is remembered.

## Files

| File                                                                                        | Role                                                                                                                |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `shared/src/geo-locale.ts`                                                                  | The rule and the contract of `GET /api/geo/locale`.                                                                 |
| `backend/src/modules/geo/{locale,routes}.ts`                                                | The decision (header, then table) and the public route (`/api/geo` is a public prefix in `plugins/team-access.ts`). |
| `backend/src/lib/geo/{ip,brazil,ranges-build,self-check}.ts`, `br-ranges.generated.ts`      | Reading addresses, the lookup, the table builder, the generated data.                                               |
| `backend/src/scripts/update-geo-ranges.ts`                                                  | `npm run geo:update`.                                                                                               |
| `frontend/src/i18n/{geoLocale,locales}.ts`, `main.tsx`                                      | Asking, caching for the tab, and the order of what the app starts in.                                               |
| `backend/test/geo-ip.test.ts`, `geo-locale.test.ts`, `frontend/src/i18n/geoLocale.test.tsx` | Tests of every layer.                                                                                               |
