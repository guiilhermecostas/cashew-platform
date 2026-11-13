/** The payment flow, shared by the SVG diagram and the Markdown export. */
export const FLOW_STEPS = [
  { actor: 'Your server', action: 'POST /v1/payment-sessions' },
  { actor: 'Cash.ew', action: 'returns checkoutUrl' },
  { actor: 'Customer', action: 'pays on /pay/:id' },
  { actor: 'Your server', action: 'GET /v1/payment-sessions/:id' },
] as const;

export const FLOW_DESCRIPTION =
  'Your server creates a payment session with a secret key. Cash.ew returns a checkout URL. The customer pays on the hosted checkout page, where Cash.ew collects the card details. Your server then retrieves the session to read the final status.';
export const FLOW_NOTE =
  'Card details are typed into Cash.ew’s secure, encrypted card fields on the checkout page and never reach your server. Cash.ew confirms the result with the card network and records it, so you always read the outcome from the API.';
