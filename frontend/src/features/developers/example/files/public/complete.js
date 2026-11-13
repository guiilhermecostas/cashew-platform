/*
 * Result page. The customer lands here after the Cash.ew checkout. The address only tells us WHICH order to look at: the outcome
 * (paid, declined, expired...) is asked from our server, which reads it from the Cash.ew API. Text is set with textContent only.
 */
const POLL_MS = 2000;
const MAX_MS = 60000;

const section = document.querySelector('.result');
const title = document.getElementById('result-title');
const text = document.getElementById('result-text');
const icon = document.getElementById('result-icon');
const amountLine = document.getElementById('result-amount');
const checkAgain = document.getElementById('check-again');
const refund = document.getElementById('refund');

const orderId = new URLSearchParams(window.location.search).get('order') ?? '';
let startedAt = Date.now();
let timer;

const money = (amount, currency) => {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
};

function render(state, symbol, heading, message) {
  section.dataset.state = state;
  icon.textContent = symbol;
  title.textContent = heading;
  text.textContent = message;
}

/** Shows a final result and returns true, or returns false while the payment is still open. */
function showStatus(data) {
  amountLine.hidden = !data.amount;
  if (data.amount) amountLine.textContent = `Amount: ${money(data.amount, data.currency)}`;
  refund.hidden = !data.refundable;
  checkAgain.hidden = true;
  if (data.status === 'succeeded') {
    render('paid', '✓', 'Payment received', 'Thank you! Your payment went through.');
  } else if (data.status === 'refunded') {
    render('info', '↺', 'Payment refunded', 'This payment was refunded.');
  } else if (data.status === 'failed') {
    render('failed', '✕', 'Payment declined', 'The payment did not go through and you were not charged. You can go back and try again.');
  } else if (data.status === 'expired') {
    render('failed', '✕', 'Payment link expired', 'This payment was not completed in time. Nothing was charged.');
  } else {
    return false;
  }
  return true;
}

function schedule() {
  if (Date.now() - startedAt < MAX_MS) {
    timer = setTimeout(poll, POLL_MS);
    return;
  }
  render(
    'waiting',
    '…',
    'Still waiting for the payment',
    'Cash.ew has not confirmed a payment yet. If you paid a moment ago, check again.',
  );
  checkAgain.hidden = false;
}

async function poll() {
  clearTimeout(timer);
  try {
    const response = await fetch(`/api/orders/${orderId}`, { headers: { Accept: 'application/json' } });
    if (response.status === 404) {
      render('failed', '?', 'Order not found', 'We could not find this order. It may belong to an earlier visit to the shop.');
      return;
    }
    if (!response.ok) throw new Error('unavailable');
    if (!showStatus(await response.json())) schedule();
  } catch {
    schedule(); // a hiccup (network, server restarting): keep trying until the time is up
  }
}

checkAgain.addEventListener('click', () => {
  startedAt = Date.now();
  checkAgain.hidden = true;
  render('waiting', '…', 'Checking your payment…', 'We are asking Cash.ew for the result.');
  poll();
});

refund.addEventListener('click', async () => {
  refund.disabled = true;
  try {
    const response = await fetch(`/api/orders/${orderId}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) throw new Error('refund failed');
    startedAt = Date.now();
    await poll();
  } catch {
    text.textContent = 'The refund could not be made. Please try again.';
  }
  refund.disabled = false;
});

if (/^ord_[a-f0-9]{32}$/.test(orderId)) {
  poll();
} else {
  render('failed', '?', 'Order not found', 'This page needs an order. Go back to the shop and start again.');
}
