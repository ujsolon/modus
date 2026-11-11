// POST /api/feedback — 👍/👎 on a result (SPEC.md §2 S4.6).
// Stores request_id + helpful + verdict only. No images (SPEC.md §9.5).

import { getConfig } from './_env.js';
import { logRequest } from './_store.js';
import { json, badRequest } from './_response.js';

function getBody(req) {
  const b = req.body;
  if (typeof b === 'string') {
    try { return JSON.parse(b); } catch { return null; }
  }
  return b && typeof b === 'object' ? b : null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return badRequest(res, 'Use POST.');
  const cfg = getConfig();
  const body = getBody(req);
  if (!body || typeof body.request_id !== 'string' || typeof body.helpful !== 'boolean') {
    return badRequest(res, 'Provide { request_id, helpful }.');
  }
  await logRequest(cfg, {
    kind: 'feedback',
    requestId: body.request_id,
    helpful: body.helpful,
    verdict: body.verdict || null,
    ts: new Date().toISOString(),
  });
  return json(res, 200, { ok: true });
}
