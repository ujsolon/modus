// POST /api/check — SPEC.md §3, §4, §6, §7.
// Portable handler: expects req.body (parsed JSON) and res.status(n).json(obj),
// which both the Vercel Node runtime and scripts/dev-server.mjs provide.

import { getConfig } from './_env.js';
import { LABELS } from './_criteria.js';
import {
  assertDataUrl,
  parseDecision,
  estimateCostUsd,
  isRetryable,
  backoffSeconds,
  decideOnce,
  decideMock,
  ContractError,
} from './_jev.js';
import { computeVerdict } from './_verdict.js';
import { redactImages } from './_redact.js';
import { getDailyCost, addDailyCost, incrAmbiguous, logRequest } from './_store.js';
import { NEXT_STEPS, DISCLAIMER, NOT_SCAM_LIMITATION } from './_templates.js';
import {
  badRequest,
  imageConstraint,
  redactionUnavailable,
  upstreamBusy,
  billingAmbiguous,
  dailyLimit,
  json,
} from './_response.js';

const MAX_IMAGES = 5;
const MAX_DECODED_BYTES_PER_IMAGE = 16 * 1024 * 1024; // handoff §3
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getBody(req) {
  const b = req.body;
  if (typeof b === 'string') {
    try {
      return JSON.parse(b);
    } catch {
      return null;
    }
  }
  return b && typeof b === 'object' ? b : null;
}

function approxDecodedBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const b64 = dataUrl.slice(comma + 1);
  return Math.floor((b64.length * 3) / 4);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return badRequest(res, 'Use POST.');
  const cfg = getConfig();
  const requestId = crypto.randomUUID();

  const body = getBody(req);
  if (!body) return badRequest(res, 'Request body must be JSON.');

  // --- validate images ---
  const images = body.images;
  if (!Array.isArray(images) || images.length === 0) return badRequest(res, 'Provide 1–5 images.');
  if (images.length > MAX_IMAGES) return badRequest(res, `At most ${MAX_IMAGES} images per check.`);
  for (const url of images) {
    try {
      assertDataUrl(url);
    } catch {
      return imageConstraint(res, 'Images must be PNG or JPEG data URLs (webp/HEIC not accepted).');
    }
    if (approxDecodedBytes(url) > MAX_DECODED_BYTES_PER_IMAGE) {
      return imageConstraint(res, 'An image exceeds 16 MiB decoded — re-take or drop one.');
    }
  }

  // --- consent is mandatory (SPEC.md §9.3) ---
  if (!body.consent || body.consent.provider_transmission !== true) {
    return badRequest(res, 'Provider-transmission consent is required to analyze.');
  }

  // --- daily cost cap (SPEC.md §4.6) ---
  if ((await getDailyCost(cfg)) >= cfg.dailyCostCapUsd) return dailyLimit(res);

  // --- Layer-2 redaction backstop (SPEC.md §6.2) ---
  let analysisImages = images;
  const redaction = await redactImages(images, cfg);
  if (redaction.unavailable && !body.redaction_ack) {
    return redactionUnavailable(
      res,
      `Auto number-blanking is unavailable (${redaction.reason}). Please double-check your boxes, then submit again.`,
    );
  }
  if (!redaction.unavailable) analysisImages = redaction.images;

  // --- call Jev (mock or real, with retry policy) ---
  let attemptResult = null;
  let lastStatus = 0;
  if (cfg.mockJev) {
    attemptResult = await decideMock(cfg, analysisImages);
  } else {
    if (!cfg.apiKey || cfg.apiKey.includes('REPLACE_ME')) {
      return upstreamBusy(res, 'Server is missing an OpenRouter key (or MOCK_JEV should be enabled).');
    }
    for (let attempt = 0; attempt < cfg.maxAttempts; attempt++) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), cfg.timeoutMs);
      let r;
      try {
        r = await decideOnce(cfg, analysisImages, { signal: ac.signal });
      } finally {
        clearTimeout(timer);
      }
      lastStatus = r.status;

      if (r.status === 0) {
        // No HTTP response (client timeout / network) → billing_ambiguous; do NOT retry.
        await incrAmbiguous(cfg);
        return billingAmbiguous(
          res,
          "We couldn't confirm the result (the request may still have been processed). You may re-check.",
        );
      }
      if (r.status === 200) {
        attemptResult = r;
        break;
      }
      if (r.status === 400 || r.status === 413) {
        return imageConstraint(res, 'The analysis service rejected an image (format/size). Re-take or drop one.');
      }
      if (r.status === 401 || r.status === 403 || r.status === 404) {
        // Config bug — never retry (handoff §7).
        return upstreamBusy(res, 'Analysis service configuration error.');
      }
      if (isRetryable(r.status) && attempt < cfg.maxAttempts - 1) {
        await sleep(backoffSeconds(attempt) * 1000);
        continue;
      }
      attemptResult = r; // non-retryable or attempts exhausted
      break;
    }
  }

  if (!attemptResult || attemptResult.status !== 200 || !attemptResult.payload) {
    return upstreamBusy(res, `Analysis service busy (status ${lastStatus}). Please try again.`);
  }

  // --- strict parse; ContractError → never invent a verdict (SPEC.md §3) ---
  let parsed;
  try {
    parsed = parseDecision(attemptResult.payload, LABELS);
  } catch (e) {
    const detail = e instanceof ContractError ? e.message : 'unparseable response';
    await logRequest(cfg, { requestId, ts: new Date().toISOString(), nImages: images.length, verdict: 'error', error: detail });
    return upstreamBusy(res, 'Analysis returned an unexpected result. Please try again.');
  }

  const { verdict, topProbability, evidenceState } = computeVerdict(parsed, cfg.abstentionThreshold);

  // --- cost accounting + request log (no image bytes — SPEC.md §9.5) ---
  const costUsd = estimateCostUsd(attemptResult.usage, cfg.pricePerMInput);
  if (typeof costUsd === 'number') await addDailyCost(cfg, costUsd);
  await logRequest(cfg, {
    requestId,
    ts: new Date().toISOString(),
    nImages: images.length,
    inputTokens: attemptResult.usage?.input_tokens ?? null,
    costUsd,
    verdict,
    evidenceState,
    latencyMs: attemptResult.latencyMs,
    refused: parsed.refused,
    redaction: redaction.unavailable ? 'unavailable_acked' : redaction.skipped ? 'skipped' : `blanked:${redaction.redacted || 0}`,
    model: attemptResult.payload?.model || cfg.model,
  });

  return json(res, 200, {
    request_id: requestId,
    verdict, // scam | not_scam | invalid
    top_probability: topProbability, // number | null
    probabilities: parsed.probabilities, // object | null
    evidence_state: evidenceState, // high | moderate | limited
    limitation: verdict === 'not_scam' ? NOT_SCAM_LIMITATION : null,
    next_steps: NEXT_STEPS[verdict] || NEXT_STEPS.invalid,
    disclaimer: DISCLAIMER,
    cost_usd: costUsd,
    model: attemptResult.payload?.model || cfg.model,
    mock: cfg.mockJev,
  });
}
