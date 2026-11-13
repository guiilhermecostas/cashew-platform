/*
 * Shop page. It never sees a secret key: it asks OUR server (/api/checkout) to create the payment and then sends the customer
 * to the Cash.ew hosted checkout. Everything is written with textContent (never innerHTML), so no text can inject markup.
 */
const list = document.getElementById('products');
const notice = document.getElementById('notice');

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
  button.disabled = true;
  button.textContent = 'Opening checkout…';
  let wait = 0;
  try {
    const { ok, data } = await api('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Only the product id and the quantity. The price is decided by the server.
      body: JSON.stringify({ productId: product.id, quantity }),
    });
    if (ok && isSafeCheckoutUrl(data.checkoutUrl)) {
      window.location.assign(data.checkoutUrl);
      return;
    }
    show(data.error?.message ?? 'We could not start the payment. Please try again.');
    wait = Number(data.error?.retryAfter ?? 0) * 1000; // the server passes on Cash.ew's Retry-After on rate limits
  } catch {
    show('We could not reach the shop server. Please try again.');
  }
  setTimeout(() => {
    button.disabled = false;
    button.textContent = 'Pay with Cash.ew';
  }, wait);
}

function card(product) {
  const item = el('li', 'product');
  const id = `qty-${product.id}`;
  item.append(
    el('h2', 'product-name', product.name),
    el('p', 'product-desc', product.description),
    el('p', 'product-price', money(product.amount, product.currency)),
  );

  const row = el('div', 'buy');
  const label = el('label', 'qty-label', 'Quantity');
  label.htmlFor = id;
  const select = el('select', 'qty');
  select.id = id;
  for (let n = 1; n <= 10; n += 1) select.append(new Option(String(n), String(n)));
  const button = el('button', 'button', 'Pay with Cash.ew');
  button.type = 'button';
  button.addEventListener('click', () => pay(product, Number(select.value), button));
  row.append(label, select, button);
  item.append(row);
  return item;
}

async function start() {
  try {
    const { ok, data } = await api('/api/products');
    const products = ok && Array.isArray(data.products) ? data.products : [];
    if (!products.length) show('The catalogue could not be loaded. Is the server running?');
    list.append(...products.map(card));
  } catch {
    show('The catalogue could not be loaded. Is the server running?');
  }
  list.setAttribute('aria-busy', 'false');
}

start();
