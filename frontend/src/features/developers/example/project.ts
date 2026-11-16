/**
 * The example project, as data. The files in ./files are the SINGLE source of truth: they are real files (so tests can run them),
 * imported here as raw text. The tab renders them, the Copy buttons copy them and the zip download packs exactly these bytes.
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
import { msg } from '../../../i18n/runtime';
import type { Language } from './highlight';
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

export const PROJECT_NAME = 'cashew-example-shop';
export const ZIP_FILENAME = `${PROJECT_NAME}.zip`;
/** The base URL written in the source `.env.example`; the tab replaces it with this app's own origin (same convention as the docs). */
export const SOURCE_BASE_URL = 'http://localhost:5173';
export const SHOP_URL = 'http://localhost:3000';

const FILES: readonly ProjectFile[] = [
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

/**
 * The project files for a reader. `base` is the Cash.ew address shown in `.env.example` (this app's own origin in the Documentation
 * tab convention). Every consumer (viewer, Copy, zip) must go through this function so they all see the same bytes.
 */
export function projectFiles(base: string = SOURCE_BASE_URL): ProjectFile[] {
  return FILES.map((f) =>
    f.path === '.env.example' ? { ...f, content: f.content.replace(`CASHEW_BASE_URL=${SOURCE_BASE_URL}`, `CASHEW_BASE_URL=${base}`) } : f,
  );
}

/** The entries of the downloadable zip: everything inside one top-level folder, so unzipping never scatters files. */
export function zipEntries(base: string = SOURCE_BASE_URL): ZipEntry[] {
  return projectFiles(base).map((f) => ({ path: `${PROJECT_NAME}/${f.path}`, content: f.content }));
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
