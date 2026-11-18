# Cash.ew example shop: card, Apple Pay and Google Pay

A tiny shop that takes **card** payments with the Cash.ew API, and lets customers pay with **Apple Pay** or **Google Pay** where their device supports
them. The customer picks a product, is sent to the Cash.ew hosted checkout, pays there, and comes back to a page that shows the **verified** result.

**Apple Pay and Google Pay need no extra code.** They are card payments made with a wallet, and they are part of the card form of the Cash.ew checkout:
the checkout shows a wallet button by itself when the customer's browser and wallet can use one. This project is the card project with its page copy and this
README adapted. `server.js` creates exactly the same payment session (no `paymentMethod`), and the money, the fees and the result you read from the API
are the same as for any card payment.
