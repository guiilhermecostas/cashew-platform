# Languages of the web app

English is the **source** language (its text is in the code and costs nothing to load). Every other language is a catalogue of
`English text → translation`, in its own chunk, loaded only for the people who chose it. Decision record: [ADR-0028](../../../docs/adr/0028-languages.md).

| Language           | Code    | Catalogue                     |
| ------------------ | ------- | ----------------------------- |
| English            | `en`    | none (the code is English)    |
| Português (Brasil) | `pt-BR` | `pt-BR/*.ts`, `pt-BR/docs.ts` |

## Writing texts

```tsx
import { t, tn, tc, rich, msg } from '../../i18n'; // from anywhere in src: adjust the path

t('Create payment'); // a text
t('Hello, {name}', { name }); // values are TEXT; never build a sentence from pieces
tn(count, '{n} payment', '{n} payments'); // a count: the plural rules of each language ({n} is the formatted number)
tc('status', 'Open'); // same English word, another meaning: a context
rich('Read the <link>guide</link>', { link: (c) => <Link to="/docs">{c}</Link> }); // the CODE decides what a marked part becomes
const LABELS = { open: msg('Open'), paid: msg('Paid') }; // a table of labels: mark the text, translate where it is shown
t(LABELS[status]);
```

- **Everything a person reads goes through `t()`**: text, `aria-label`, `title`, `placeholder`, `alt`, toasts, dialogs, empty states, `<option>`s, table
  headers, validation messages written in the front end, tab titles.
- **Never translate**: the brand (`Cash.ew`), API terms (endpoints, JSON field names, headers, event names, error codes, enum values such as `succeeded`),
  currency codes, code samples, URLs, and text typed by users or returned as data (names, descriptions, metadata).
- The key is the English text **exactly**: change an English text and its catalogue entries must change too (`npm run i18n:check` tells you).
- **Dates, numbers and money**: never `new Intl.…('en-GB' | 'en-US')` or `toLocaleString('en-US')`; use `dateFormatter()`, `numberFormatter()`,
  `money()`, `formatDate()`… from `lib/format`, which follow the language. Country names: `Intl.DisplayNames` with the active language.
- Texts that come from the server (error messages) are translated where `ApiError` is created (`tServer`): add the English text, or a pattern with
  `{placeholders}`, to `pt-BR/messages.ts`.
- A text that is built at run time (`t(variable)`, a template with `${}`) cannot be extracted: use `{placeholders}`, or `msg()` for tables of labels.
  `// i18n-ignore` on the line (or the line before) silences the check for the rare case that is deliberate.

## The catalogue

The **staff console** (`/admin`) has its own files, `pt-BR/admin/<area>.ts` (a separate chunk fetched only there; same keys, same rules; a text the app already
translates keeps the app's wording). `npm run i18n:check` scans `features/admin` too.

`pt-BR/<area>.ts` exports `Record<English, Portuguese>`; one file per area so people can work in parallel (`ui`, `shell`, `home`, `payments`,
`balances`, `kpi`, `wallets`, `onboarding`, `settings`, `team`, `auth`, `checkout`, `developers`, `landing`, `notifications`, `messages`), and `docs.ts` for the
documentation. `{placeholders}` must match the English; a plural entry is `one|other`; a `rich` entry keeps the same `<tags>`.

```
npm run i18n:check                                   # the whole app: fails on a missing, unused or inconsistent entry
npm run i18n:check -- --paths=features/payments      # only the texts of those folders (comma-separated), while you work on them
```

## Brazilian Portuguese: tone and glossary

Natural, clear, neutral-formal Brazilian Portuguese (you = "você"); no literal calques; sentence case like the English; keep length close to the English
(buttons and table headers must not wrap). Use ONE term for each concept:

| English               | Português                                                   |     | English               | Português                        |
| --------------------- | ----------------------------------------------------------- | --- | --------------------- | -------------------------------- |
| payment               | pagamento                                                   |     | refund                | reembolso                        |
| payout / withdrawal   | saque                                                       |     | balance               | saldo                            |
| available balance     | saldo disponível                                            |     | wallet (payout)       | carteira                         |
| payment link          | link de pagamento                                           |     | checkout (page)       | checkout                         |
| API key               | chave de API                                                |     | webhook (endpoint)    | webhook                          |
| signing secret        | segredo de assinatura                                       |     | delivery (webhook)    | entrega                          |
| attempt / retry       | tentativa / nova tentativa                                  |     | test mode / live mode | modo de teste / modo de produção |
| Test / Live           | Teste / Produção                                            |     | dashboard             | painel                           |
| settings              | configurações                                               |     | team / member         | equipe / membro                  |
| owner / full access   | titular / acesso total                                      |     | invite                | convidar / convite               |
| two-step verification | verificação em duas etapas                                  |     | authenticator app     | app autenticador                 |
| recovery code         | código de recuperação                                       |     | identity verification | verificação de identidade        |
| sign in / sign out    | entrar / sair                                               |     | sign up               | criar conta                      |
| fee                   | taxa                                                        |     | customer              | cliente                          |
| succeeded / failed    | aprovado / recusado (payments), concluído / falhou (others) |     | pending               | pendente                         |
| refunded              | reembolsado                                                 |     | chargeback            | chargeback                       |

Status words must be consistent across pages (the same English status = the same Portuguese everywhere).
