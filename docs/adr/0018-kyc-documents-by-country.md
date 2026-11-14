# ADR-0018: Identity documents follow each country's rules

- Status: Accepted
- Date: 2026-11

## Context

The identity verification asked every merchant for the same three things ("government-issued ID", proof of address, company registration), whatever the
country. Cash.ew onboards businesses worldwide (every country except the comprehensively sanctioned ones), and countries differ in what counts as
proof of identity: Brazil uses the RG and the CNH, Portugal the Cartão de Cidadão, Mexico the INE, India the Aadhaar and the PAN, and some documents have two sides
while others are one file. A generic upload cannot say what is missing, and the reviewers could not tell which document a file was.

## Decision

1. **A catalogue, in one place.** `shared/src/kyc-countries.ts` lists, per country and business type, the _slots_ a verification needs and, for each slot, the
   _kinds_ of document that fill it, with their _sides_. The API, the web app and the staff console all read it. Countries without an entry use generic rules.
   The catalogue is a reviewable list that the company's compliance team must validate; it is not legal advice.
2. **The server decides.** Every upload names `type` (slot), `kind` and `side`, and is judged against the rules of the account's **stored** country and
   business type, under the account row lock (a change of country between the first look and the write cannot sneak a file in). Unknown fields are refused.
   The same `isSatisfied` function decides the "Documents" step and the submit.
3. **One choice per slot, nothing deleted silently.** Another kind for a slot replaces the files of the kind it is not (the person's explicit upload); a newer file for the
   same kind and side replaces the older one. A change of country or business type **keeps** the files but marks those that no longer fit (`counts: false`); they do
   not count and cannot pass the submit. Files from before the feature (no kind) keep satisfying their slot.
4. **Data.** Migration `0006_kyc_document_kinds`: `kyc_documents.kind` and `.side` (NULL together for legacy files, a CHECK on their format), a unique index
   on (account, slot, kind, side) that backs the replacement rule against races, and the new slot `company_tax_registration` (Brazil's CNPJ card, the US EIN letter…).
5. **Staff see it.** The review shows each file's kind and side, whether it still counts, and the country's checklist.

## Consequences

- Reviewers know what each file is and what is missing; merchants are told exactly which documents their country accepts, with local names.
- Adding or changing a country is one edit plus a test; a malformed rule fails the catalogue's integrity test.
- Compliance owns the content of the catalogue. Until it is validated per country, treat the rules as a sensible default.
- A merchant who changes country must redo the documents that no longer fit (they are told which).
