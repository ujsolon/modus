// POST /api/feedback — 👍/👎 on a result, plus the "Do you think this is a scam?"
// disagreement signal on not_scam results (SPEC.md §2 S4.6).
// Stores request_id + helpful/user_says_scam + verdict only. No images (SPEC.md §9.5).

import { getConfig } from './_env.js';
import { getBody } from './_body.js';
import { logRequest } from './_store.js';
import { json, badRequest } from './_response.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return badRequest(res, 'Use POST.');
  const cfg = getConfig();
  const body = getBody(req);
  if (!body || typeof body.request_id !== 'string') {
    return badRequest(res, 'Provide { request_id } with helpful and/or user_says_scam.');
  }
  const hasHelpful = typeof body.helpful === 'boolean';
  const hasBelief = typeof body.user_says_scam === 'boolean';
  const helpfulInvalid = body.helpful !== undefined && body.helpful !== null && !hasHelpful;
  const beliefInvalid = body.user_says_scam !== undefined && body.user_says_scam !== null && !hasBelief;
  if ((!hasHelpful && !hasBelief) || helpfulInvalid || beliefInvalid) {
    return badRequest(res, 'Provide boolean helpful and/or user_says_scam.');
  }
  await logRequest(cfg, {
    kind: 'feedback',
    requestId: body.request_id,
    helpful: hasHelpful ? body.helpful : null,
    userSaysScam: hasBelief ? body.user_says_scam : null,
    verdict: body.verdict || null,
    ts: new Date().toISOString(),
  });
  return json(res, 200, { ok: true });
}
