# ADR-0034 — Withdrawals to a Pix key, and PIX OUT (withdrawals requested by the merchant's own system)

**Status:** Accepted

**Context.** Merchants with a BRL balance (ADR-0032) could only withdraw it in USDT, with an exchange rate. They want to be paid out by Pix, to a key they register and
that is reviewed like a wallet, and some want their OWN system to ask for a Pix withdrawal to any key through the API. Both move money out of the platform: the rules of
ADR-0017 (one transaction, the account lock, an append-only ledger, a state machine, idempotency) must hold, and PIX OUT adds a capability that has to be off by default,
switched on by two different parties and cheap to switch off. The Pix partner's documentation we have covers receiving payments only: **there is no payout endpoint we may
call**, so a Pix withdrawal is sent by a person of our team, exactly like a USDT one.

**Decision.**

- **A Pix key is a payout account.** `bank_accounts` gets `kind` (`wallet` | `pix`) and `pix_key_type` (`cpf`, `cnpj`, `email`, `phone`, `random`). It goes through the same road as a wallet:
  an e-mailed code + a fresh authenticator code, a manual review, a waiting period after approval, up to 5 per kind, the same key never twice (a keyed hash, a partial unique index),
  encrypted at rest (AAD `bank:<id>`), shown masked, frozen by the same trigger. The key is read as the TYPE the merchant picked (`shared/src/pix-keys.ts`: checksums for CPF/CNPJ, real
  area codes for phones, version-4 UUIDs for random keys).
- **A Pix withdrawal is a `payouts` row with `rail = 'pix'`.** BRL only, no exchange. The request's `amount` is what the RECIPIENT receives (`net_amount`); a flat fee in centavos is added on top;
  the balance is debited `amount = net_amount + fee` (the DB already forces the ledger debit to equal the withdrawal). Everything is integer centavos (`quotePixPayout`, shared by server, app and console).
  The terms (fee, minimum, limits, approval threshold, waiting period) live in `payout_settings`, a merchant may override them in `accounts`, and what decides the amount is frozen on the row.
- **ONE creation function** (`modules/pix-out/create.ts`) for both ways in (dashboard with a saved key; API with any key). In one transaction under the account row's lock: not blocked → idempotency →
  [API, live] both switches, the waiting periods, the owner's two-step, the key's capability → quote → [dashboard] the saved key (locked: approved, past its waiting period) → the pause after a
  password/two-factor change → limits (one transfer, 24 hours, per hour) → a repeated recipient and amount → the balance → the authenticator code is spent → the debit and the row together.
- **The database is the second line.** `payouts_pix_shape_chk` (BRL, no USDT side, `amount = net_amount + fee`, the end-to-end id's shape, approval only when needed); the status machine in
  `cashew_payouts_guard` (pending → in_transit → paid | failed | canceled; nothing comes back; a held withdrawal cannot be started or paid before its approval; the approval and the end-to-end id are set once);
  `cashew_pix_balance_guard` (a Pix debit that would take the available balance below zero is refused, whatever code inserts it); unique indexes on `(account_id, idempotency_key)`, on the end-to-end id
  (one bank payment pays one withdrawal), and on the debit/credit-back of a withdrawal (a failed or canceled withdrawal returns its whole amount exactly once).
- **PIX OUT** = `POST /v1/pix-payouts` (+ `GET` one, list, `limits`) with a secret key. Capability = ALL of: staff allowed it (an administrator, `pix_out:manage`, a fresh single-use code in the request,
  audited, e-mail to the account's users) AND the account OWNER switched it on (password re-confirmation + a fresh code, audited, e-mail) AND the waiting period after that has passed AND the owner has two-factor
  authentication AND the key is a LIVE key created WITH the `pix_out` permission (only the owner can give it, with a fresh code; older keys never get it; it has its own waiting period). Staff switching it off
  clears both switches and stops the API at once; the owner can switch off at any time. `Idempotency-Key` is required. A test key is a simulation and needs none of it. Error code: `pix_out_not_enabled`.
- **Abuse controls**: minimum, per-transfer maximum, rolling 24 hours (pending counts), per hour (429), a probable duplicate (same recipient + amount within 2 minutes under another key), the anti-takeover pause,
  the waiting period of a new key and of a new capable API key, and a large amount (`approval_threshold`) is held (`pending_review`) until an administrator approves it: a different permission from sending it.
- **Staff fulfil manually**: they see the masked key, reveal the key to pay (audited, only once approved), send the Pix in the bank and record the bank's end-to-end id (`E…`, 32 characters). Failing returns
  the amount. The seam for a future partner payout call is `completePayout` (the proof of payment) and the state machine: nothing else changes.
- **Secrets**: a key/CPF never appears in a log, an audit event, a webhook, an API response (masked label only), an e-mail or the request hash (a keyed HMAC); it is stored encrypted under the withdrawal (AAD `payout:<id>`).

**Consequences.** (+) one road for money out, enforced twice (application and database); PIX OUT cannot be on by accident, by one party or by an old key; every refusal is a stable code and audited.
(−) a Pix withdrawal is not instant: a person sends it. (−) the fee, limits and waiting periods are placeholders until the real terms are set in the staff console (Payout settings › Pix withdrawals).
(−) `phone` keys accept only Brazilian area codes; a key the bank does not know is refused by the bank, not by us (we do not call the directory).
