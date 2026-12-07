// Copies the web app's files into www/, the folder Capacitor packages into the phone app.
// Tests, the local dev server and the service worker (not needed inside the app) are left out.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const FILES = ['index.html', 'privacy.html', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'css', 'js', 'fonts'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of FILES) {
  const src = join(root, f);
  if (!existsSync(src)) throw new Error('missing ' + f);
  cpSync(src, join(out, f), { recursive: true, filter: s => !s.endsWith('README.md') });
}
console.log('www/ ready:', FILES.join(', '));
