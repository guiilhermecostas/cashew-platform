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
