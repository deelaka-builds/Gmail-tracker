// Builds the unpacked extension into ../extension-unpacked (the folder you load in Brave).
// Run with: npm run build:ext
import { build } from 'esbuild';
import { mkdirSync, rmSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { iconPng } from './icons.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'extension-unpacked');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'icons'), { recursive: true });

await build({
  entryPoints: {
    content: join(here, 'src/content/index.ts'),
    background: join(here, 'src/background/index.ts'),
    popup: join(here, 'src/ui/popup.ts'),
    options: join(here, 'src/ui/options.ts'),
    history: join(here, 'src/ui/history.ts'),
  },
  outdir: out,
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  minify: false,
  sourcemap: false,
  legalComments: 'inline',
  banner: { js: '/* Mail Tracker (personal). AGPL-3.0. Based on github.com/samrathreddy/mail-tracker by Samrath Reddy. Gmail selectors from gmail.js (MIT). */' },
  logLevel: 'warning',
});

for (const f of ['popup.html', 'popup.css', 'options.html', 'options.css', 'history.html', 'history.css', 'page.css']) copyFileSync(join(here, 'src/ui', f), join(out, f));
copyFileSync(join(here, 'manifest.json'), join(out, 'manifest.json'));
copyFileSync(join(here, '..', 'LICENSE'), join(out, 'LICENSE'));
for (const s of [16, 32, 48, 128]) writeFileSync(join(out, 'icons', `icon${s}.png`), iconPng(s));
const version = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')).version;
console.log(`Built Mail Tracker ${version} into ${out}`);
