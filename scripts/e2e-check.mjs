// Local e2e: POST a real PNG to /api/check in MOCK mode and print the response.
// Usage: node scripts/e2e-check.mjs [port] [image-path]
//   or:  E2E_IMAGE=path/to/image.png node scripts/e2e-check.mjs [port]
import { readFileSync } from 'node:fs';

const port = process.argv[2] || '3100';
const imagePath = process.argv[3] || process.env.E2E_IMAGE || 'C:/Users/DELL/Documents/modus_decisions_gate/corpus_scaffold/images/scaf-0000-0.png';

const png = readFileSync(imagePath);
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;

const body = {
  images: [dataUrl],
  consent: { provider_transmission: true },
};

const t0 = Date.now();
const resp = await fetch(`http://localhost:${port}/api/check`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const text = await resp.text();
console.log(`HTTP ${resp.status} in ${Date.now() - t0}ms (image: ${png.length} bytes)`);
let out;
try { out = JSON.parse(text); } catch { out = text; }
console.log(JSON.stringify(out, null, 2).slice(0, 2000));
