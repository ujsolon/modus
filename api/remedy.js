// POST /api/remedy — on-demand scam-type identification for "What to do now".
// Separate Decisions call (CLASSIFICATION_HANDOVER.md §6 fallback b): the frozen
// verdict contract in /api/check is untouched. Stateless: the client re-sends the
// same redacted images it submitted for the check. Classifications only — all
// user-facing wording comes from the versioned REMEDY_STEPS table.

import { getConfig } from './_env.js';
import { getBody } from './_body.js';
import {
  assertDataUrl,
  parseDecision,
  estimateCostUsd,
  isRetryable,
  backoffSeconds,
} from './_jev.js';
import {
  SCAM_TYPES,
  TYPE_QUESTION,
  TYPE_LABELS,
  REMEDY_STEPS,
  decideTypeOnce,
  decideTypeMock,
  topType,
} from './_remedy.js';
import { NEXT_STEPS, DISCLAIMER } from './_templates.js';
import { getDailyCost, addDailyCost, incrAmbiguous, logRequest } from './_store.js';
import {
  badRequest,
  imageConstraint,
  upstreamBusy,
  billingAmbiguous,
  dailyLimit,
  json,
} from './_response.js';

const MAX_IMAGES = 5;
const MAX_DECODED_BYTES_PER_IMAGE = 16 * 1024 * 1024;
const LOW_CONFIDENCE_NOTE = 'Best-guess type — the safe steps below apply either way.';
const UNKNOWN_TYPE_NOTE = 'Could not confidently identify the scam type — general scam steps below.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function approxDecodedBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return badRequest(res, 'Use POST.');
  const cfg = getConfig();
  const requestId = crypto.randomUUID();
  const deadline = Date.now() + cfg.functionBudgetMs;
  const RESPONSE_RESERVE_MS = 2000;

  const body = getBody(req);
  if (!body) return badRequest(res, 'Request body must be JSON.');
  if (body.verdict !== 'scam') return badRequest(res, 'Scam-type lookup is only available for a scam verdict.');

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

  // daily cost cap (shared with /api/check)
  if ((await getDailyCost(cfg)) >= cfg.dailyCostCapUsd) return dailyLimit(res);

  let attemptResult = null;
  let lastStatus = 0;
  if (cfg.mockJev) {
    attemptResult = await decideTypeMock(cfg, images);
  } else {
    if (!cfg.apiKey || cfg.apiKey.includes('REPLACE_ME')) {
      return upstreamBusy(res, 'Server is missing an OpenRouter key (or MOCK_JEV should be enabled).');
    }
    for (let attempt = 0; attempt < cfg.maxAttempts; attempt++) {
      const remaining = deadline - RESPONSE_RESERVE_MS - Date.now();
      if (remaining < cfg.minAttemptMs) break;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), Math.min(cfg.timeoutMs, remaining));
      let r;
      try {
        r = await decideTypeOnce(cfg, images, { signal: ac.signal });
      } finally {
        clearTimeout(timer);
      }
      lastStatus = r.status;
      if (r.status === 0) {
        await incrAmbiguous(cfg);
        return billingAmbiguous(
          res,
          "We couldn't confirm the result (the request may still have been processed). You may try again.",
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
        return upstreamBusy(res, 'Analysis service configuration error.');
      }
      if (isRetryable(r.status) && attempt < cfg.maxAttempts - 1) {
        const backoffMs = backoffSeconds(attempt) * 1000;
        if (deadline - RESPONSE_RESERVE_MS - Date.now() - backoffMs >= cfg.minAttemptMs) {
          await sleep(backoffMs);
          continue;
        }
      }
      attemptResult = r;
      break;
    }
  }

  if (!attemptResult) {
    return upstreamBusy(res, 'Scam-type lookup timed out. Please try again.');
  }
  if (attemptResult.status !== 200 || !attemptResult.payload) {
    return upstreamBusy(res, `Analysis service busy (status ${lastStatus}). Please try again.`);
  }

  // strict parse; never invent a type on a contract violation
  let parsed;
  try {
    parsed = parseDecision(attemptResult.payload, SCAM_TYPES, TYPE_QUESTION);
  } catch {
    await logRequest(cfg, { requestId, ts: new Date().toISOString(), nImages: images.length, verdict: 'remedy', error: 'unparseable response' });
    return upstreamBusy(res, 'Scam-type lookup returned an unexpected result. Please try again.');
  }

  // refusal or abstention → null type → generic scam steps (handover §6.5)
  const top = topType(parsed.probabilities);
  let scamType = null;
  if (!parsed.refused) {
    if (top && top.value < cfg.abstentionThreshold) scamType = null;
    else scamType = parsed.label;
  }
  const topProb = top ? top.value : null;
  const note = scamType === null ? UNKNOWN_TYPE_NOTE : topProb !== null && topProb < 0.6 ? LOW_CONFIDENCE_NOTE : null;

  const costUsd = estimateCostUsd(attemptResult.usage, cfg.pricePerMInput);
  if (typeof costUsd === 'number') await addDailyCost(cfg, costUsd);
  await logRequest(cfg, {
    requestId,
    ts: new Date().toISOString(),
    nImages: images.length,
    verdict: 'remedy',
    scamType,
    topProbability: topProb,
    costUsd,
    latencyMs: attemptResult.latencyMs,
    refused: parsed.refused,
    model: attemptResult.payload?.model || cfg.model,
  });

  return json(res, 200, {
    request_id: requestId,
    scam_type: scamType, // one of SCAM_TYPES | null
    label: scamType ? TYPE_LABELS[scamType] : null,
    next_steps: scamType ? REMEDY_STEPS[scamType] : NEXT_STEPS.scam,
    note,
    top_probability: topProb,
    disclaimer: DISCLAIMER,
    cost_usd: costUsd,
    model: attemptResult.payload?.model || cfg.model,
    mock: cfg.mockJev,
  });
}