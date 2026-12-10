// Local single-origin server: serves the built frontend (dist/) + /api/* using
// the SAME handlers that run on Vercel. No Vercel CLI needed for internal e2e.
//
//   npm run build && npm start          → http://localhost:3000  (full app)
//   node scripts/dev-server.mjs --api-only --port 3000  (pairs with `npm run dev`)
//
// Node runs the ESM handlers directly; no backend build step.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = join(ROOT, 'dist');
const DATA = join(ROOT, 'data');

// --- minimal .env loader (no dependency) ---
function loadEnv() {
  const envPath = join(ROOT, '.env');
  try {
    const txt = readFileSync(envPath, 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i.exec(line);
      if (!m) continue;
      const key = m[1];
      let val = m[2];
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    /* no .env — use process.env / defaults */
  }
}

loadEnv();

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const API_ONLY = process.argv.includes('--api-only');
const portArg = process.argv.indexOf('--port');
const PORT_OVERRIDE = portArg !== -1 ? Number.parseInt(process.argv[portArg + 1], 10) : null;
const LISTEN_PORT = PORT_OVERRIDE || PORT;
const MAX_BODY_BYTES = 12 * 1024 * 1024; // local headroom for 10 images

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function makeResShim(res) {
  const shim = {
    statusCode: 200,
    status(n) {
      shim.statusCode = n;
      return shim;
    },
    json(obj) {
      const bodyStr = JSON.stringify(obj);
      res.writeHead(shim.statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(bodyStr),
      });
      res.end(bodyStr);
      return shim;
    },
  };
  return shim;
}

async function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        rejectBody(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

async function handleApi(req, res, pathname) {
  const map = {
    '/api/check': '../api/check.js',
    '/api/explain': '../api/explain.js',
    '/api/remedy': '../api/remedy.js',
    '/api/feedback': '../api/feedback.js',
  };
  const mod = map[pathname];
  if (!mod) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'not_found', message: 'Unknown API route.' } }));
    return;
  }
  let bodyStr = '';
  try {
    bodyStr = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : '';
  } catch (e) {
    const status = e.status || 400;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: status === 413 ? 'payload_too_large' : 'bad_request', message: e.message } }));
    return;
  }
  let parsedBody = null;
  if (bodyStr) {
    try {
      parsedBody = JSON.parse(bodyStr);
    } catch {
      parsedBody = bodyStr;
    }
  }
  const handler = (await import(new URL(mod, import.meta.url))).default;
  const shim = makeResShim(res);
  try {
    await handler({ method: req.method, url: req.url, body: parsedBody, headers: req.headers }, shim);
  } catch (e) {
    if (!res.writableEnded) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'server_error', message: String(e?.message || e) } }));
    }
  }
}

// Local-only corpus route: the game reads /data/*, but data/ must never be
// copied into dist/ or public/. JSON is uncached so regenerated keys are fresh.
async function serveData(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname.slice('/data'.length));
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Bad path');
    return;
  }
  const filePath = normalize(join(DATA, rel));
  if (!filePath.startsWith(DATA + sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }
  const ext = extname(filePath).toLowerCase();
  if (ext !== '.png' && ext !== '.json') {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': ext === '.json' ? 'no-store' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const filePath = normalize(join(DIST, rel));
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const s = await stat(filePath);
    if (s.isDirectory()) throw new Error('dir');
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    // SPA fallback → index.html
    try {
      const data = await readFile(join(DIST, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found. Did you run `npm run build`?');
    }
  }
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (pathname === '/game' || pathname === '/game/') {
    res.writeHead(302, { Location: '/game.html' });
    res.end();
    return;
  }
  if (pathname.startsWith('/data/')) return serveData(req, res, pathname);
  if (pathname.startsWith('/api/')) return handleApi(req, res, pathname);
  if (API_ONLY) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'api_only', message: 'API-only mode; frontend served by Vite.' } }));
    return;
  }
  return serveStatic(req, res, pathname);
});

server.listen(LISTEN_PORT, () => {
  const mock = process.env.MOCK_MODE !== '0';
  console.log(`\n  modus dev server → http://localhost:${LISTEN_PORT}`);
  console.log(`  mode: ${API_ONLY ? 'api-only' : 'full (static + api)'}`);
  console.log(`  model: ${mock ? `MOCK (verdict='${process.env.MOCK_VERDICT || 'scam'}', no billing)` : 'LIVE (billable)'}`);
  console.log(`  redaction backstop: ${process.env.REDACTION_BACKSTOP_ENABLED === '1' ? 'ON' : 'OFF (Layer-1 client boxing only)'}`);
  if (!mock && !process.env.OPENROUTER_API_KEY) console.log('  ⚠ LIVE mode but OPENROUTER_API_KEY is empty — checks will fail.');
  console.log('');
});
