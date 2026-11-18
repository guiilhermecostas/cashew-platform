## Apple Pay and Google Pay

**What the customer sees on the Cash.ew checkout**

| Customer's device                                                   | What is shown                               |
| ------------------------------------------------------------------- | ------------------------------------------- |
| iPhone, iPad or Mac, Safari, with a card in Apple Wallet            | An **Apple Pay** button, then the card form |
| Chrome (Android or computer), signed in to Google with a saved card | A **Google Pay** button, then the card form |
| Any other browser or device                                         | The card form only                          |

Nothing is shown that the device cannot use, so you never have to detect the wallet yourself. The page copy in `public/index.html` says "Pay with
card, Apple Pay or Google Pay", and the checkout decides which of them each customer gets.

**Wallet checklist**

- [ ] Create the payment session exactly as in the card project and send the customer to `checkoutUrl`. There is no wallet script, no button and no extra field to add.
- [ ] Nothing to turn on or register on your side: the wallets are part of the Cash.ew checkout.
- [ ] Try Apple Pay with Safari on an iPhone, iPad or Mac that has a card in Apple Wallet, and Google Pay with Chrome signed in to a Google account that has a saved card. In test mode no real money moves.
- [ ] If the checkout you open is labelled **Simulated checkout**, it has no card form and therefore no wallet buttons. Use a checkout with the card form to see them.
- [ ] A browser without a wallet card shows the card form only. That is correct, not a bug.
- [ ] Do not promise a wallet to every customer. Say "card, Apple Pay or Google Pay" and let the checkout show what each device supports.
- [ ] Read the result from the API (`GET /v1/payment-sessions/:id`), never from the address the customer comes back with. A wallet payment is a card payment and ends the same way.
