## How it works

1. `public/app.js` checks the details in the page (quick feedback while the customer types) and calls `POST /api/checkout` with
   `{ productId, quantity, customer: { name, phone, taxId } }`. It never sends an amount.
2. `server.js` checks the details **again**: the page can be bypassed, so only the server's check counts. Both use the same rules, in `public/mbway.js`.
   It looks the price up in its own catalogue, then calls `POST /v1/payment-sessions` with `paymentMethod: "mbway"`, `currency: "eur"`, the amount in cents,
   the `customer` and an `Idempotency-Key` derived from the order id. Cash.ew asks the customer in their MB WAY app right away. The browser gets `{ checkoutUrl, orderId }`
   and nothing else.
3. The browser goes to `checkoutUrl`: the Cash.ew page that waits for the approval ("Approve in the MB WAY app").
4. Cash.ew sends the customer back to `/complete.html?order=<orderId>`.
5. `public/complete.js` polls `GET /api/orders/:orderId` every 2 seconds for up to a minute. `server.js` reads the status with
   `GET /v1/payment-sessions/:id` and returns `{ status, amount, currency }`. The status stays `open` until the customer approves, then `succeeded` or `failed`.

Two rules matter most: the **amount is decided by the server**, and the **status is read from the API**, never from the address the customer arrives with.
The name, phone number and NIF are passed on to Cash.ew and are neither stored nor logged by this shop.

## Amounts and VAT

`amount` is the price **you receive** (before Cash.ew's fee), in cents: `1200` is 12.00 EUR. For MB WAY, Portuguese VAT of **23%** is added on top and paid by the
customer, rounded to the cent (half a cent up): the customer pays 12.00 + 2.76 = 14.76 EUR. The shop page shows both. After payment, `GET /v1/payment-sessions/:id`
returns `amount` (what you receive) and an `mbway` object with `vat` and `totalAmount`. MB WAY payments cannot be refunded through the API (`409 payment_not_refundable`),
so the refund button of the other projects is not offered here.

## Let the customer choose: card or MB WAY

Set `PAYMENT_METHODS=card,mbway` in `.env` (the default is `mbway`). Then `server.js` sends `paymentMethods: ["card", "mbway"]` and no `customer`: the Cash.ew checkout
shows the choice, and a customer who picks MB WAY types their phone number and NIF there. The shop page hides the details form. Card payments in this project are in euros too,
because the same request offers MB WAY, which exists only in EUR.
