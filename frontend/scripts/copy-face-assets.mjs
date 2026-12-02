// Copies the runtime of the face-landmark model (@mediapipe/tasks-vision, Apache-2.0) from node_modules into public/face-assets/, so the face page loads it from
// OUR origin (the CSP allows scripts from nowhere else). Runs before `vite` (dev) and `vite build`. The model file itself (face_landmarker.task) is committed:
// frontend/public/face-assets/README.md says where it comes from and its SHA-256, and src/features/face/check/assets.test.ts pins both.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'face-assets');
// The package keeps its `package.json` out of `exports`, so it is looked up on disk: the workspace root first (npm hoists it there), then this package.
const pkgDir = [join(here, '..', '..', 'node_modules'), join(here, '..', 'node_modules')]
  .map((nm) => join(nm, '@mediapipe', 'tasks-vision'))
  .find((d) => existsSync(join(d, 'package.json')));
if (!pkgDir) {
  console.error('face assets: @mediapipe/tasks-vision is not installed (run `npm ci`).');
  process.exit(1);
}
const pinned = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).devDependencies['@mediapipe/tasks-vision'];
const installed = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version;
if (pinned !== installed) {
  console.error(`face assets: package.json pins ${pinned} but ${installed} is installed.`);
  process.exit(1);
}
mkdirSync(join(out, 'wasm'), { recursive: true });
const files = [
  ['vision_bundle.mjs', 'vision_bundle.mjs'],
  ['wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.js'],
  ['wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_internal.wasm'],
];
for (const [from, to] of files) {
  if (!existsSync(join(pkgDir, from))) {
    console.error(`face assets: ${from} is missing from @mediapipe/tasks-vision ${installed}.`);
    process.exit(1);
  }
  copyFileSync(join(pkgDir, from), join(out, to));
}
if (!existsSync(join(out, 'face_landmarker.task'))) {
  console.error('face assets: public/face-assets/face_landmarker.task is missing (it is committed to the repository).');
  process.exit(1);
}
console.log(`face assets: @mediapipe/tasks-vision ${installed} copied to public/face-assets/`);
