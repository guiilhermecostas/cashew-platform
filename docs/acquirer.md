# Acquirer: the payment provider's keys (`/admin` › Acquirer)

The keys the platform charges cards with are configured by an **administrator** in the staff console, not in the server's environment. Design and reasons: [ADR-0019](adr/0019-acquirer-credentials.md).
Controls: [`security.md`](security.md) section 13. API: [`api.md`](api.md#acquirer-keys-apiadminacquirer).

## What you need

- A role of `admin` (reviewers and support do not see the page).
- Your authenticator app. **Every change asks for a fresh 6-digit code**, and a code cannot be used twice: if you just used one, wait for the next.
- From Stripe (Dashboard > Developers): the **secret key**, the **publishable key** and a **webhook signing secret** for each mode you want. Use Stripe's _Test mode_ for the test keys.
  A _restricted_ key (`rk_…`) works if it may write PaymentIntents and refunds and **read the balance** (the console checks the key by reading it).

## Configure the keys

1. Open **Administration › Acquirer**. Each mode (**Test**, **Live**) shows where its keys come from: **Configured** (saved here), **Environment (legacy)** (the server's `STRIPE_*` variables) or **Not configured**.
2. In Stripe, add a **webhook endpoint** with the address shown under the mode (`https://<your-app>/webhooks/stripe/test` or `/live`), subscribing to `payment_intent.succeeded`, `payment_intent.payment_failed`,
   `payment_intent.canceled`, `charge.succeeded` and `charge.refunded`. Copy its **signing secret** (`whsec_…`).
3. Click **Configure keys**, paste the three keys and enter your authenticator code. For **Live** also type `LIVE`.
4. Cash.ew asks Stripe about the key **before** saving it. If Stripe refuses it, or says it belongs to the other mode, nothing is saved and the code is not spent. When it works, the dialog shows the Stripe
   account the key belongs to. Check that it is the account you expect.
5. The keys apply to **new payments immediately** (on every server within a few seconds). Payments already made keep working.

The page never shows a key again, only its last characters. All administrators receive an e-mail every time keys are added, replaced or removed, and the audit log records who, which mode, the hints and the Stripe account.

## Rotate or replace keys

**Replace keys** (same dialog). Paste the new secret and publishable keys. If they belong to the **same Stripe account** you may leave the webhook signing secret empty (the stored one is kept); keys of **another**
account need that account's webhook signing secret. In Stripe, roll the keys and delete the old ones afterwards. Refunds of payments made with the old key keep working through the new key of the same account.

To rotate only the **webhook secret**: paste the same keys again with the new `whsec_…`.

## Remove keys

**Remove keys** asks for a code (and `LIVE` for live). Afterwards the legacy environment keys take over if the server still has them; otherwise **test** uses the built-in sandbox (simulated, no money) and **live**
stops taking payments (`503`; live never uses the sandbox). The webhook endpoint answers `503` until keys are added again, so Stripe keeps retrying events it could not deliver.

## Moving from the environment variables

Keys saved here win over `STRIPE_*`. Once everything works from the console, **delete the `STRIPE_*` variables** from the server (Render > Environment), so a leaked hosting dashboard no longer holds the keys.
Nothing breaks while both exist.

## If something goes wrong

| What you see                                      | Meaning and what to do                                                                                                                                                                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "That code is not valid"                          | Wrong, old or already used. Wait for the next code. Five wrong codes lock the account for 15 minutes (the same lockout as signing in).                                                                   |
| "Stripe did not accept this key"                  | A typo, a revoked key, or a restricted key without permission to read the balance.                                                                                                                       |
| "Stripe says this key belongs to live/test mode"  | A key of the other mode in the wrong place.                                                                                                                                                              |
| "Stripe could not be reached… Nothing was saved." | A temporary problem on Stripe's side or the network. Try again (a new code).                                                                                                                             |
| **Cannot be read**                                | The keys were stored with another `ENCRYPTION_KEY`. That mode refuses payments until you enter the keys again. Never change `ENCRYPTION_KEY` without a plan: see [`security.md`](security.md) section 9. |
| Lost your authenticator device                    | Another administrator (or an operator with `npm run admin:reset`) re-issues it: [`admin.md`](admin.md#3-lost-device-or-password). Until then nobody can change the keys with your account.               |
| Payments in the wrong mode / "not available"      | The mode has no keys (test uses the sandbox, live answers 503). Configure it.                                                                                                                            |

## Back up `ENCRYPTION_KEY`

The keys are encrypted with `ENCRYPTION_KEY` (the same key that protects verification data and wallet addresses). **If it is lost, the saved keys cannot be recovered** (you would enter them again) and neither can
the other encrypted data. Keep a copy in a password manager.

## MB WAY credentials (the second card on the page)

MB WAY (Portugal, EUR) goes through a payment partner (EaglePay). Its **live** credentials (Client ID, public key, secret key) are entered in the **EaglePay · MB WAY** card with the same protections as the Stripe keys:
administrators only, a fresh single-use authenticator code, the word `LIVE`, verification with the partner before saving ("Check only" verifies and saves nothing), encrypted at rest, only hints shown, audited and
e-mailed. There is no test mode at the partner: test mode is the built-in simulator. Guide, webhook address and operations: [`mbway.md`](mbway.md); design: [ADR-0022](adr/0022-mbway.md).

## Pix credentials (the third card on the page)

Pix (Brazil, BRL) goes through a payment partner too. Its **live** credentials (the platform credential, sent as `Authorization`, and the store code, sent as `Store-Code`) are entered in the **Pix · Brazil**
card with the same protections as the other keys: administrators only, a fresh single-use authenticator code, the word `LIVE`, a check with the partner before saving ("Check only" verifies and saves nothing
and creates nothing at the partner), encrypted at rest, only hints shown, audited and e-mailed. There is no test mode at the partner: test mode is the built-in simulator. **Nothing is registered in the partner's
dashboard**: the address that reports a charge is generated per charge. Ask the partner to release the server's outbound IP addresses if it restricts them. Guide and operations: [`pix.md`](pix.md); design: [ADR-0032](adr/0032-pix-brl.md).
