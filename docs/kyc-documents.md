# Identity documents by country

The "Upload your documents" step of the identity verification asks for the documents **of the country the business registered**: Brazil
asks for an RG or a CNH, Portugal for a Cartão de Cidadão or a passport, and so on. The rules live in one place and are used by the API, the web
app and the staff console. Decision record: [ADR-0018](adr/0018-kyc-documents-by-country.md).

> **The catalogue is a reviewable list, not legal advice.** The company's compliance team must validate the documents of every country it
> opens before going live there. Countries without an explicit entry use the generic rules below.

## How it works

- **Slot**: what a file is _for_: `identity_document` (the person's, or the company's legal representative's), `proof_of_address`,
  `company_registration`, `company_tax_registration`.
- **Kind**: which document fills a slot: `rg`, `cnh`, `passport`, `cartao_cnpj`… The person picks **one kind per slot**.
- **Side**: `single` (one file: a passport page, a whole PDF) or `front` + `back` (a card: both files are needed).
- A slot is satisfied when **one accepted kind has all its sides**. The same function (`isSatisfied`) decides the "Documents" step and the
  submit, so a verification cannot be submitted with an incomplete set.
- The rules come from the account's **stored** country and business type, never from the request: a client cannot choose the rules it is checked
  against. The upload form carries only `type` (slot), `kind` and `side`; any other field is refused.

Code: `shared/src/kyc-countries.ts` (the catalogue and its pure functions), `backend/src/modules/kyc/requirements.ts` (the rules applied to
what is stored), `backend/src/modules/kyc/documents.ts` (storing), `frontend/src/features/onboarding/DocumentSlot.tsx` (the cards).

## Replacing and changing your mind

| The person…                                       | What happens                                                                                                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| uploads again for the same kind and side          | The new file **replaces** the old one (database and disk).                                                                                                                                                                                        |
| uploads the other side of the same kind           | Both are kept.                                                                                                                                                                                                                                    |
| uploads **another kind** for the slot (RG → CNH)  | The files of the kind it is not are replaced: one choice per slot. The page says so before they upload.                                                                                                                                           |
| changes the country or the business type          | Files are **kept**, but those that no longer fit stop counting (`counts: false`). The page lists them, and the person removes them or uploads the documents the new country asks for (that upload replaces them). The submit refuses the old set. |
| has files from before this feature (no kind/side) | They still satisfy their slot (`kind`/`side` are `NULL`); nobody can create such a file any more.                                                                                                                                                 |

At most **16** files per application (the largest rule set needs 4; the rest is room for files that stopped fitting). Each file: PDF, JPEG or PNG,
up to 5 MB, content checked by magic bytes, encrypted at rest (unchanged).

## Brazil

| Business type | Slot                                           | Accepted                                                                                                                               |
| ------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Individual    | Identity document                              | **RG** (front + back; the new CIN counts as RG) **or** **CNH** (one file: a scan/photo showing front and back, or the CNH Digital PDF) |
| Individual    | Proof of address (_comprovante de residência_) | Conta de consumo (luz, água, gás, telefone, internet), extrato bancário / fatura de cartão, or contrato de locação; last 3 months      |
| Company       | Company registration                           | Contrato Social (with the latest amendment), **or** CCMEI (MEI), **or** Requerimento de Empresário                                     |
| Company       | CNPJ registration                              | Cartão CNPJ                                                                                                                            |
| Company       | Legal representative's identity document       | RG (front + back) or CNH                                                                                                               |

The CPF / CNPJ numbers themselves are asked in the details step (see `shared/src/tax-ids.ts`).

## Countries with explicit rules

Brazil, United States, United Kingdom, Portugal, Germany, France, Spain, Italy, Netherlands, Ireland, Mexico, Argentina, Colombia, Chile, Peru,
Uruguay, India, United Arab Emirates, Nigeria, South Africa, Japan, Canada, Australia. For each: the national identity documents (with their
local names), the registration extract of a company, and, where the country has a separate tax registration, that slot too (Brazil, United
States, Mexico, Argentina, Colombia, Chile, Peru, Uruguay, India). Notes in the catalogue carry local particularities (for example Japan's My
Number card: **front only, never the back**).

**Every other country** (generic rules): identity = passport, national ID card (front + back) or driving licence (front + back); proof of
address = utility bill, bank or card statement, or an official letter; company = a registry extract or certificate of incorporation, plus the
representative's identity document.

## Adding or changing a country

One edit, in `COUNTRY_RULES` in `shared/src/kyc-countries.ts`:

```ts
XX: {
  identity: [two('national_id', 'National ID (local name)'), PASSPORT],   // two() = front + back, one() = a single file
  address: [UTILITY, BANK],                                               // optional: falls back to the generic list
  registration: [one('company_extract', 'Registry extract')],
  tax: { label: 'Tax registration', hint: '…', accepted: [one('tax_card', 'Tax card')] },  // optional second company slot
},
```

Rules: kind ids are lower-case snake case and **stable** (they are stored with every upload); a kind id is unique inside its slot; a `single` kind
has one side; a card has `front` and `back`. `backend/test/kyc-countries.test.ts` checks the integrity of the whole catalogue (every country resolves,
ids and sides are well-formed) and fails when a rule is malformed. Add a test line for the new country's explicit expectations.

## API

- `GET /api/kyc` -> `documentRequirements`: one entry per slot with `label`, `hint`, `accepted` (kinds with `label`, `sides`, `note`), and the
  progress (`satisfied`, `chosenKind`, `missingSides`); `documents[]` carry `kind`, `side` and `counts`. `requiredDocuments` remains the list of slots.
- `POST /api/kyc/documents`: multipart with `type`, `kind`, `side` and `file`. Refusals are `400 file_rejected` with a message the person can act on
  ("This type of document is not accepted in Brazil. Choose one of the listed documents.", "Upload the front and the back as separate files.").
- Staff: `GET /api/admin/verifications/:accountId` -> every document with `kind`, `kindLabel`, `side`, `counts`, and `documentChecklist` (what the
  country requires, what is complete, what is missing).

## Review checklist (for the people who approve)

1. The **checklist** on the verification page shows what the merchant's country requires and what is complete. Anything "Missing" is a reason to reject.
2. Each file shows the kind the merchant chose and its side. A file marked **Other rules** was uploaded under another country's rules: it does not count.
3. Open the files (downloads are audited) and check that each one **is** what its label says, readable, uncropped, and in the right name.
4. The name and address on the documents match the declared details.
5. Reject with a factual reason the merchant can act on (they read it).
