# Documentation index

| Document                                                         | What it covers                                                                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [project-structure.md](project-structure.md)                     | What lives where (backend, frontend, shared, database) and who may import what                                                          |
| [development.md](development.md)                                 | Run locally, scripts, conventions, testing, troubleshooting                                                                             |
| [deployment.md](deployment.md) · [pt-BR](deployment.pt-BR.md)    | **Putting it online** (Supabase + Render): step by step, e-mail DNS, go-live checklist, troubleshooting                                 |
| [environment.md](environment.md)                                 | Every `.env` file and variable, dev vs production, rotation                                                                             |
| [architecture.md](architecture.md)                               | Components, domain model, request lifecycle, deployment shape                                                                           |
| [admin.md](admin.md)                                             | **Staff console** (`/admin`): roles, creating the first administrator, daily review work, lost device                                   |
| [team.md](team.md)                                               | **Team access** (merchant dashboard): inviting people, permissions and presets, removing, security rules, developer notes               |
| [../frontend/src/i18n/README.md](../frontend/src/i18n/README.md) | **Languages** (English, Português): how to write and translate texts, the glossary, the checks that keep the catalogues complete        |
| [chargebacks.md](chargebacks.md)                                 | **Chargebacks**: the merchant tab, answering before the deadline, the staff desk and its fraud signals, operations                      |
| [reserves.md](reserves.md)                                       | **Rolling reserve** ("retenção por venda"): the rule, the staff desk, releasing by hand, the permanent lock                             |
| [security.md](security.md)                                       | Threat model, controls, key-rotation runbook, **what must be done before production**                                                   |
| [mbway.md](mbway.md)                                             | **MB WAY** (Portugal, EUR): flow, VAT, test simulator numbers, credentials, operations                                                  |
| [pix.md](pix.md)                                                 | **Pix** (Brazil, BRL): flow, the states, no tax, refunds and the MED, test simulator CPFs, credentials, operations                      |
| [api.md](api.md)                                                 | HTTP API reference (dashboard `/api`, merchant `/v1`, `/webhooks`)                                                                      |
| [fees.md](fees.md)                                               | **Fees**: the rule (5 % + $1.00 on $100.00 → $6.00), precedence, frozen on each payment, configuring it in `/admin`                     |
| [acquirer.md](acquirer.md)                                       | **Acquirer**: configuring the payment provider's keys in `/admin`, rotating them, what to do when something fails                       |
| [kyc-documents.md](kyc-documents.md)                             | **Identity documents by country**: the catalogue (RG/CNH in Brazil…), replacement rules, adding a country, review checklist             |
| [face-verification.md](face-verification.md)                     | **Face verification (Brazil)**: the e-mailed link, the guided recording, what staff see, the approval guard, privacy and operations     |
| [notifications.md](notifications.md)                             | **In-app notifications**: the merchant bell, composing and sending from `/admin`, notices the platform raises                           |
| [marketing.md](marketing.md)                                     | **E-mail campaigns**: consent, unsubscribe, sending limits, how to run a campaign safely                                                |
| [payments.md](payments.md)                                       | Card payments through Stripe, the sandbox gateway, USDT withdrawals                                                                     |
| [webhooks.md](webhooks.md)                                       | Merchant webhooks: events, signature, retries                                                                                           |
| [kpi.md](kpi.md)                                                 | KPI dashboard definitions                                                                                                               |
| [brand.md](brand.md)                                             | **Logo and colours**: the palette taken from the logo, where each colour is used, the AA checks, how to change it                       |
| [geo-locale.md](geo-locale.md)                                   | **Language by country** (first visit at the front door): the rule, the two sources, privacy, how to refresh the Brazilian address table |
| [landing.md](landing.md)                                         | **Landing page** (`/welcome`, and `/` for guests): routes, structure, the calculator, tokens, contrast, robots.txt                      |
| [developer-portal.md](developer-portal.md)                       | The Developers page, documentation content and the example project                                                                      |
| [adr/](adr/README.md)                                            | Architecture decision records                                                                                                           |
| [../database/README.md](../database/README.md)                   | Database schema file, create / back up / restore, list of tables                                                                        |
