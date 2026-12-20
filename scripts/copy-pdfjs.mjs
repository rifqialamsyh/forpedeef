// Copies the fonts and decoders pdf.js needs, so nothing is fetched from a CDN.
import { cpSync, rmSync } from 'node:fs';
const from = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const to = new URL('../public/pdfjs/', import.meta.url);
rmSync(to, { recursive: true, force: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(new URL(dir, from), new URL(dir, to), { recursive: true });
}
