// POST /api/explain — on-demand explanations (SPEC.md §11).
// When Tier-2 is disabled this returns STATIC, non-generative guidance (no
// billing, no image analysis) so the UI never dead-ends. When TIER2_ENABLED and
// TIER2_MODEL are set it calls the generative model. Stateless either way: the
// client re-sends the same preprocessed images (no server-side image retention).

import { getConfig } from './_env.js';
import { assertDataUrl, estimateCostUsd } from './_jev.js';
import { json, badRequest, upstreamBusy } from './_response.js';
import { DISCLAIMER, STATIC_SCAM_EXPLANATION } from './_templates.js';
import { getDailyCost, addDailyCost } from './_store.js';

const SYSTEM_PROMPT =
  'You are a scam-analysis assistant for Philippine users. Given conversation screenshot(s) ' +
  'already judged SCAM, list 2–4 concrete red flags that are VISIBLE in the images. Ground every ' +
  'flag in what is actually shown; never speculate about unseen messages. Classify scam_type, ' +
  'language, and platform. Match the user language (Taglish/Tagalog/English). Be concise.';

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
  // Same function-level deadline approach as /api/check: the single Tier-2 call
  // must fit inside the remaining budget (vercel.json maxDuration is the hard limit).
  const deadline = Date.now() + cfg.functionBudgetMs;
  if (!cfg.tier2Enabled || !cfg.tier2Model) {
    const body = getBody(req);
    if (body?.verdict && body.verdict !== 'scam') {
      return badRequest(res, 'Explanations are only available for a scam verdict.');
    }
    return json(res, 200, { ...STATIC_SCAM_EXPLANATION, static: true, disclaimer: DISCLAIMER });
  }

  const body = getBody(req);
  if (!body) return badRequest(res, 'Request body must be JSON.');
  const images = body.images;
  if (!Array.isArray(images) || images.length === 0 || images.length > 5) return badRequest(res, 'Provide 1–5 images.');
  for (const url of images) {
    try { assertDataUrl(url); } catch { return badRequest(res, 'Images must be PNG/JPEG data URLs.'); }
  }
  if (body.verdict !== 'scam') return badRequest(res, 'Explanations are only available for a scam verdict.');

  // daily cost cap (shared with /api/check)
  if ((await getDailyCost(cfg)) >= cfg.dailyCostCapUsd) {
    return json(res, 429, { error: 'Daily cost limit reached. Try again tomorrow.' });
  }

  const content = [{ type: 'text', text: 'Explain the red flags in these scam screenshot(s).' }];
  for (const url of images) content.push({ type: 'image_url', image_url: { url } });

  try {
    const remaining = Math.max(cfg.minAttemptMs, deadline - Date.now() - 2000);
    const r = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(remaining),
      body: JSON.stringify({
        model: cfg.tier2Model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'explanation',
            strict: true,
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['red_flags', 'scam_type', 'language', 'platform'],
              properties: {
                red_flags: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
                scam_type: { type: 'string' },
                language: { type: 'string' },
                platform: { type: 'string' },
              },
            },
          },
        },
      }),
    });
    if (!r.ok) return upstreamBusy(res, `Explanation service error (${r.status}).`);
    const data = await r.json();
    const text = data?.choices?.[0]?.message?.content;
    const parsed = typeof text === 'string' ? JSON.parse(text) : text;
    // record cost (shared daily cap with /api/check)
    const costUsd = estimateCostUsd(data?.usage, cfg.pricePerMInput);
    if (typeof costUsd === 'number') await addDailyCost(cfg, costUsd);
    return json(res, 200, { ...parsed, disclaimer: DISCLAIMER });
  } catch (e) {
    return upstreamBusy(res, 'Explanation unavailable right now. The verdict still stands.');
  }
}
