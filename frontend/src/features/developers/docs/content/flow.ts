/** The payment flow, shared by the SVG diagram and the Markdown export. */
export const FLOW_STEPS = [
  { actor: 'Your server', action: 'POST /v1/payment-sessions' },
  { actor: 'Cash.ew', action: 'returns checkoutUrl' },
  { actor: 'Customer', action: 'pays on /pay/:id' },
  { actor: 'Your server', action: 'GET /v1/payment-sessions/:id' },
] as const;

/** MB WAY (Portugal): the customer approves in their MB WAY app instead of typing a card. */
export const MBWAY_FLOW_STEPS = [
  { actor: 'Your server', action: 'POST /v1/payment-sessions' },
  { actor: 'Customer’s phone', action: 'MB WAY app asks them' },
  { actor: 'Customer', action: 'approves the payment' },
  { actor: 'Your server', action: 'webhook or GET /v1/payment-sessions/:id' },
] as const;
export const MBWAY_FLOW_DESCRIPTION =
  'Your server creates a payment session with paymentMethod mbway and the customer’s phone number and NIF. Cash.ew asks the customer in their MB WAY app. The customer approves the payment in the app. Cash.ew tells your server by webhook, and you can always read the result with GET /v1/payment-sessions/:id.';
export const MBWAY_FLOW_NOTE =
  'The customer never types a card. They approve in the MB WAY app, usually within a minute. The result is confirmed by Cash.ew before it reaches you.';

export const FLOW_DESCRIPTION =
  'Your server creates a payment session with a secret key. Cash.ew returns a checkout URL. The customer pays on the hosted checkout page, where Cash.ew collects the card details. Your server then retrieves the session to read the final status.';
export const FLOW_NOTE =
  'Card details are typed into Cash.ew’s secure, encrypted card fields on the checkout page and never reach your server. Cash.ew confirms the result with the card network and records it, so you always read the outcome from the API.';

/** Pix (Brazil): the customer pays a QR code or a copy-and-paste code in their bank app. */
export const PIX_FLOW_STEPS = [
  { actor: 'Your server', action: 'POST /v1/payment-sessions' },
  { actor: 'Customer', action: 'scans or pastes the Pix code' },
  { actor: 'Customer’s bank', action: 'moves the money by Pix' },
  { actor: 'Your server', action: 'webhook or GET /v1/payment-sessions/:id' },
] as const;
export const PIX_FLOW_DESCRIPTION =
  'Your server creates a payment session in BRL with paymentMethod pix and the payer’s name and CPF or CNPJ, or sends the customer to the hosted checkout. Cash.ew returns the Pix code. The customer scans the QR code or pastes the code in their bank app and pays. Cash.ew confirms the payment, tells your server by webhook, and you can always read the result with GET /v1/payment-sessions/:id.';
export const PIX_FLOW_NOTE =
  'The customer pays in their own bank app, usually within seconds. Cash.ew confirms every Pix payment before it reaches you, so you never have to trust the customer’s browser.';

/** The states of a Pix charge, in the order they usually happen, with how each one ends. Shared by the diagram and the Markdown export. */
export const PIX_STATE_STEPS = [
  { actor: 'pending', action: 'the code can be paid' },
  { actor: 'paid', action: 'money received' },
  { actor: 'refund_requested', action: 'a full refund is on its way' },
  { actor: 'refunded', action: 'the money went back' },
] as const;
export const PIX_STATE_BRANCHES = [
  { from: 'pending', to: 'expired', action: 'nobody paid in time, or it was cancelled' },
  { from: 'paid', to: 'med', action: 'the customer’s bank took it back (MED)' },
] as const;
export const PIX_STATES_DESCRIPTION =
  'A Pix charge starts as pending. When it is paid it becomes paid. A paid charge can be refunded in full: it goes to refund_requested and then to refunded. A pending charge that nobody pays becomes expired. A paid charge can also be taken back by the customer’s bank through the MED, and then it is med.';
export const PIX_STATES_NOTE =
  'pending and expired never move money. A paid charge is in your balance; a refund takes the amount out once it is confirmed, and a MED takes it out at once (a chargeback opens).';
