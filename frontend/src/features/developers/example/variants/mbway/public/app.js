/*
 * Shop page (MB WAY). It never sees a secret key: it asks OUR server (/api/checkout) to create the payment and then sends the customer
 * to the Cash.ew checkout. The details MB WAY needs are checked here for quick feedback and again by the server (the page can be bypassed).
 * Everything is written with textContent (never innerHTML), so no text can inject markup.
 */
import { VAT_RATE_BPS, checkCustomer, mbwayVat } from '/mbway.js';

const list = document.getElementById('products');
const notice = document.getElementById('notice');
const customerBox = document.getElementById('customer');
const inputs = {
  name: document.getElementById('customer-name'),
  phone: document.getElementById('customer-phone'),
  taxId: document.getElementById('customer-taxid'),
};
const errors = {
  name: document.getElementById('customer-name-error'),
  phone: document.getElementById('customer-phone-error'),
  taxId: document.getElementById('customer-taxid-error'),
};

/** Set from /api/products: false when the Cash.ew checkout asks for the details itself (PAYMENT_METHODS=card,mbway). */
let askForCustomer = true;
const payLabel = () => (askForCustomer ? 'Pay with MB WAY' : 'Pay with Cash.ew');

const money = (amount, currency) => {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
};

const show = (message) => {
  notice.textContent = message;
  notice.hidden = !message;
};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Shows one message under each wrong field (and clears the others). Returns true when something is wrong; the first wrong field gets the focus. */
function showFieldErrors(fields) {
  let first = null;
  for (const [name, input] of Object.entries(inputs)) {
    const message = typeof fields[name] === 'string' ? fields[name] : '';
    errors[name].textContent = message;
    errors[name].hidden = !message;
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    if (message && !first) first = input;
  }
  first?.focus();
  return first !== null;
}

/** Asks the server for JSON. Resolves { ok, data }; HTTP errors do not throw, network errors do. */
async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

const isSafeCheckoutUrl = (value) => {
  try {
    return ['https:', 'http:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

async function pay(product, quantity, button) {
  show('');
  let customer;
  if (askForCustomer) {
    const checked = checkCustomer({ name: inputs.name.value, phone: inputs.phone.value, taxId: inputs.taxId.value });
    if (showFieldErrors(checked.ok ? {} : checked.fields)) return;
    customer = checked.customer;
  }
  button.disabled = true;
  button.textContent = 'Opening checkout…';
  let wait = 0;
  try {
    const { ok, data } = await api('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The product, the quantity and who pays. The price is decided by the server.
      body: JSON.stringify({ productId: product.id, quantity, ...(customer ? { customer } : {}) }),
    });
    if (ok && isSafeCheckoutUrl(data.checkoutUrl)) {
      window.location.assign(data.checkoutUrl);
      return;
    }
    // A problem with the details is shown under the fields; anything else as a message above the products.
    const onFields = data.error?.fields ? showFieldErrors(data.error.fields) : false;
    if (!onFields) show(data.error?.message ?? 'We could not start the payment. Please try again.');
    wait = Number(data.error?.retryAfter ?? 0) * 1000; // the server passes on Cash.ew's Retry-After on rate limits
  } catch {
    show('We could not reach the shop server. Please try again.');
  }
  setTimeout(() => {
    button.disabled = false;
    button.textContent = payLabel();
  }, wait);
}

function card(product) {
  const item = el('li', 'product');
  const id = `qty-${product.id}`;
  const vat = el('p', 'product-vat');
  item.append(
    el('h2', 'product-name', product.name),
    el('p', 'product-desc', product.description),
    el('p', 'product-price', money(product.amount, product.currency)),
    vat,
  );

  const row = el('div', 'buy');
  const label = el('label', 'qty-label', 'Quantity');
  label.htmlFor = id;
  const select = el('select', 'qty');
  select.id = id;
  for (let n = 1; n <= 10; n += 1) select.append(new Option(String(n), String(n)));
  const button = el('button', 'button', payLabel());
  button.type = 'button';
  button.addEventListener('click', () => pay(product, Number(select.value), button));

  // MB WAY adds VAT on top of the price and the customer pays it: show what they will be asked to approve.
  const showTotal = () => {
    const { vat: tax, total } = mbwayVat(product.amount * Number(select.value));
    vat.textContent = `With MB WAY: ${money(total, product.currency)} (price + ${VAT_RATE_BPS / 100}% VAT ${money(tax, product.currency)})`;
  };
  select.addEventListener('change', showTotal);
  showTotal();

  row.append(label, select, button);
  item.append(row);
  return item;
}

async function start() {
  try {
    const { ok, data } = await api('/api/products');
    const products = ok && Array.isArray(data.products) ? data.products : [];
    askForCustomer = data.askForCustomer !== false;
    customerBox.hidden = !askForCustomer;
    if (!products.length) show('The catalogue could not be loaded. Is the server running?');
    list.append(...products.map(card));
  } catch {
    show('The catalogue could not be loaded. Is the server running?');
  }
  list.setAttribute('aria-busy', 'false');
}

start();
