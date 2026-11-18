/**
 * The example projects, as data. The files in ./files are the base project (the card checkout): real files, so tests can run them, imported here as raw
 * text. The other two projects are COMPOSED from it with strict text edits (compose.ts) and the fragments in ./variants: only what differs is written
 * again. The tab renders the composed files, the Copy buttons copy them and the zip download packs exactly these bytes.
 */
// Stored as `env.example` (no leading dot): Vite refuses to serve or import any file named `.env*`. The project calls it `.env.example`.
import envExample from './files/env.example?raw';
import packageJson from './files/package.json?raw';
import appJs from './files/public/app.js?raw';
import completeHtml from './files/public/complete.html?raw';
import completeJs from './files/public/complete.js?raw';
import indexHtml from './files/public/index.html?raw';
import styleCss from './files/public/style.css?raw';
import readme from './files/README.md?raw';
import serverJs from './files/server.js?raw';
import mbwayAppJs from './variants/mbway/public/app.js?raw';
import mbwayIndexHtml from './variants/mbway/public/index.html?raw';
import mbwayRules from './variants/mbway/public/mbway.js?raw';
import mbwayEnv from './variants/mbway/env.append.txt?raw';
import mbwayReadmeHow from './variants/mbway/README.how.md?raw';
import mbwayReadmeIntro from './variants/mbway/README.intro.md?raw';
import mbwayReadmeTest from './variants/mbway/README.test.md?raw';
import mbwayCheckout from './variants/mbway/server.checkout.js.txt?raw';
import mbwayCatalogue from './variants/mbway/server.catalogue.js.txt?raw';
import mbwayStyle from './variants/mbway/style.extra.css?raw';
import walletsIndexLead from './variants/wallets/index.lead.html.txt?raw';
import walletsReadmeIntro from './variants/wallets/README.intro.md?raw';
import walletsReadmeSection from './variants/wallets/README.wallets.md?raw';
import { msg } from '../../../i18n/runtime';
import { insertAfter, insertBefore, replaceOnce, replaceRegion } from './compose';
import type { Language } from './highlight';
import { DEFAULT_VARIANT, projectName, type VariantId } from './variants';
import type { ZipEntry } from './zip';

export interface ProjectFile {
  /** Path inside the project, e.g. "public/app.js". */
  path: string;
  language: Language;
  /** One line: what this file is for. */
  purpose: string;
  /** Text content (UTF-8). */
  content: string;
}

/** The base URL written in the source `.env.example`; the tab replaces it with this app's own origin (same convention as the docs). */
export const SOURCE_BASE_URL = 'http://localhost:5173';
export const SHOP_URL = 'http://localhost:3000';

/** The base project = the card checkout. Its files are exactly the files on disk. */
const BASE: readonly ProjectFile[] = [
  {
    path: 'server.js',
    language: 'js',
    purpose: msg('Node.js server (no dependencies). Holds the secret key and talks to the Cash.ew API.'),
    content: serverJs,
  },
  { path: 'package.json', language: 'json', purpose: msg('npm start runs the server. No dependencies to install.'), content: packageJson },
  { path: '.env.example', language: 'env', purpose: msg('Copy to .env and add your TEST key. Never commit .env.'), content: envExample },
  { path: 'README.md', language: 'md', purpose: msg('Setup, how it works and what to change before production.'), content: readme },
  { path: 'public/index.html', language: 'html', purpose: msg('The shop page.'), content: indexHtml },
  { path: 'public/app.js', language: 'js', purpose: msg('Lists products and sends the customer to the Cash.ew checkout.'), content: appJs },
  { path: 'public/complete.html', language: 'html', purpose: msg('Where the customer lands after paying.'), content: completeHtml },
  { path: 'public/complete.js', language: 'js', purpose: msg('Polls the server and shows the verified result.'), content: completeJs },
  { path: 'public/style.css', language: 'css', purpose: msg('Styles: small, accessible, light and dark.'), content: styleCss },
];

type Edit = (text: string) => string;

/** A copy of `files` with one file changed. Throws when the file is not there (a rename in the base must not go unnoticed). */
function edit(files: readonly ProjectFile[], path: string, change: Edit, purpose?: string): ProjectFile[] {
  if (!files.some((f) => f.path === path)) throw new Error(`The project has no ${path}`);
  return files.map((f) => (f.path === path ? { ...f, content: change(f.content), ...(purpose ? { purpose } : {}) } : f));
}
/** A copy of `files` with `file` added right after `after`. */
function addAfter(files: readonly ProjectFile[], after: string, file: ProjectFile): ProjectFile[] {
  const at = files.findIndex((f) => f.path === after);
  if (at < 0) throw new Error(`The project has no ${after}`);
  return [...files.slice(0, at + 1), file, ...files.slice(at + 1)];
}

const README_INTRO_FROM = '# Cash.ew example shop: card\n';
const README_INTRO_UNTIL = '- `public/`: the web page';

/** Card, Apple Pay and Google Pay: the SAME server and API call (the wallets are part of the checkout's card form); page copy, package and README differ. */
function wallets(files: readonly ProjectFile[]): ProjectFile[] {
  let out = edit(files, 'package.json', (t) =>
    replaceOnce(
      replaceOnce(t, '"name": "cashew-example-shop-card"', `"name": "${projectName('wallets')}"`),
      'takes card payments',
      'takes card, Apple Pay and Google Pay payments',
    ),
  );
  out = edit(out, 'README.md', (t) =>
    insertBefore(replaceRegion(t, README_INTRO_FROM, README_INTRO_UNTIL, walletsReadmeIntro), '## How it works\n', walletsReadmeSection),
  );
  return edit(out, 'public/index.html', (t) =>
    replaceRegion(
      replaceOnce(t, '<title>Orange Shop - pay with Cash.ew</title>', '<title>Orange Shop - card, Apple Pay and Google Pay</title>'),
      '      <h1>Pick something to buy</h1>\n',
      '      <p id="notice"',
      walletsIndexLead,
    ),
  );
}

/** MB WAY: another catalogue (EUR), the customer's details, the request with `paymentMethod: "mbway"`; everything else is the base. */
function mbway(files: readonly ProjectFile[]): ProjectFile[] {
  let out = edit(files, 'package.json', (t) =>
    replaceOnce(
      replaceOnce(t, '"name": "cashew-example-shop-card"', `"name": "${projectName('mbway')}"`),
      'takes card payments',
      'takes MB WAY payments',
    ),
  );
  out = edit(out, '.env.example', (t) => t + mbwayEnv);
  out = edit(out, 'README.md', (t) => {
    let md = replaceRegion(t, README_INTRO_FROM, README_INTRO_UNTIL, mbwayReadmeIntro);
    md = replaceOnce(
      md,
      'choose a product and press **Pay with Cash.ew**.',
      'fill in the MB WAY details (use a test number below), choose a product and press **Pay with MB WAY**.',
    );
    md = replaceRegion(md, '## Pay with a test card\n', '## How it works\n', mbwayReadmeTest);
    md = replaceRegion(md, '## How it works\n', '## Webhooks (optional)\n', mbwayReadmeHow);
    return insertAfter(
      md,
      '| `CASHEW_TIMEOUT_MS`     | `10000`                 | How long to wait for the Cash.ew API.                                               |\n',
      '| `PAYMENT_METHODS`       | `mbway`                 | `mbway`, or `card,mbway` to let the customer choose on the Cash.ew checkout.        |\n',
    );
  });
  out = edit(out, 'server.js', (t) => {
    let js = replaceOnce(
      t,
      ' *   1. browser  -> this server   POST /api/checkout            { productId, quantity }\n',
      ' *   1. browser  -> this server   POST /api/checkout            { productId, quantity, customer }\n',
    );
    js = insertAfter(js, "import { fileURLToPath } from 'node:url';\n", "import { checkCustomer } from './public/mbway.js';\n");
    js = replaceRegion(js, '/** Prices live on the server.', 'const ORDER_ID_RE = ', mbwayCatalogue);
    js = replaceRegion(js, '/** POST /api/checkout  { productId, quantity }', '/** GET /api/orders/:orderId', mbwayCheckout);
    js = replaceOnce(
      js,
      'return [200, { products: PRODUCTS }, path];',
      'return [200, { products: PRODUCTS, askForCustomer: ASK_FOR_CUSTOMER }, path];',
    );
    // MB WAY payments cannot be refunded through the API (409 payment_not_refundable): do not offer the button for them.
    return replaceOnce(
      js,
      "refundable: config.mode === 'test' && session.status === 'succeeded',",
      "refundable: config.mode === 'test' && session.status === 'succeeded' && session.paymentMethod !== 'mbway',",
    );
  });
  out = edit(out, 'public/index.html', () => mbwayIndexHtml);
  out = edit(out, 'public/app.js', () => mbwayAppJs, msg('Collects the MB WAY details and sends the customer to the Cash.ew checkout.'));
  out = addAfter(out, 'public/app.js', {
    path: 'public/mbway.js',
    language: 'js',
    purpose: msg('The rules for the MB WAY details and the VAT, used by the page and by server.js.'),
    content: mbwayRules,
  });
  return edit(out, 'public/style.css', (t) => t + mbwayStyle);
}

/** Each project's files, composed once. */
const PROJECTS: Record<VariantId, readonly ProjectFile[]> = { card: BASE, wallets: wallets(BASE), mbway: mbway(BASE) };

/**
 * The files of an example project for a reader. `base` is the Cash.ew address shown in `.env.example` (this app's own origin in the Documentation
 * tab convention). Every consumer (viewer, Copy, zip) must go through this function so they all see the same bytes.
 */
export function projectFiles(base: string = SOURCE_BASE_URL, variant: VariantId = DEFAULT_VARIANT): ProjectFile[] {
  return PROJECTS[variant].map((f) =>
    f.path === '.env.example' ? { ...f, content: f.content.replace(`CASHEW_BASE_URL=${SOURCE_BASE_URL}`, `CASHEW_BASE_URL=${base}`) } : f,
  );
}

/** The entries of the downloadable zip: everything inside one top-level folder, so unzipping never scatters files. */
export function zipEntries(base: string = SOURCE_BASE_URL, variant: VariantId = DEFAULT_VARIANT): ZipEntry[] {
  return projectFiles(base, variant).map((f) => ({ path: `${projectName(variant)}/${f.path}`, content: f.content }));
}

/** The "How it works" flow (same style as the payment flow in the docs). */
export const EXAMPLE_FLOW = [
  { actor: msg('Browser'), action: 'POST /api/checkout' },
  { actor: 'server.js', action: 'POST /v1/payment-sessions' },
  { actor: msg('Customer'), action: msg('pays on /pay/:id') },
  { actor: msg('Browser'), action: 'GET /api/orders/:id' },
  { actor: 'server.js', action: 'GET /v1/payment-sessions/:id' },
] as const;

export const EXAMPLE_FLOW_DESCRIPTION = msg(
  'The browser asks the example server to start a checkout. The server creates a payment session with the secret key and returns only the checkout address. The customer pays on the Cash.ew hosted page and comes back to the shop. The shop page asks the server for the order status every two seconds, and the server reads it from the Cash.ew API.',
);
export const EXAMPLE_FLOW_NOTE = msg(
  'The secret key only exists in server.js. The browser never sees it, never sends an amount, and never decides whether an order was paid.',
);
