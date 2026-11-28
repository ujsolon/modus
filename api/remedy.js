// POST /api/remedy — on-demand classification for the result panels.
//   verdict 'scam'     → "What to do now": scam-type lookup + type-keyed remedies.
//   verdict 'not_scam' → "What is this then": message-type lookup + what-it-is copy.
// Separate Decisions calls (CLASSIFICATION_HANDOVER.md §6 fallback b): the frozen
// verdict contract in /api/check is untouched. Stateless: the client re-sends the
// same redacted images it submitted for the check. Classifications only — all
// user-facing wording comes from the versioned step tables.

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
import {
  MESSAGE_TYPES,
  MESSAGE_QUESTION,
  MESSAGE_LABELS,
  MESSAGE_STEPS,
  decideClassifyOnce,
  decideClassifyMock,
  topMessage,
} from './_classify.js';
import { NEXT_STEPS, DISCLAIMER } from './_templates.js';
import { getDailyCost, addDailyCost, incrAmbiguous, logRequest } from './_store.js';
import {
  badRequest,
  imageConstraint,
  upstreamBusy,
  billingAmbiguous,
  dailyLimit,
  json,
  err,
} from './_response.js';

const MAX_IMAGES = 10;
const MAX_DECODED_BYTES_PER_IMAGE = 16 * 1024 * 1024;
const LOW_CONFIDENCE_NOTE = 'Best-guess answer — the safe steps below apply either way.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function approxDecodedBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return badRequest(res, 'Use POST.');
  const cfg = getConfig();
  if (cfg.modelError) return err(res, 500, 'config_error', cfg.modelError, false);
  const requestId = crypto.randomUUID();
  const deadline = Date.now() + cfg.functionBudgetMs;
  const RESPONSE_RESERVE_MS = 2000;

  const body = getBody(req);
  if (!body) return badRequest(res, 'Request body must be JSON.');
  const isScam = body.verdict === 'scam';
  if (!isScam && body.verdict !== 'not_scam') {
    return badRequest(res, 'Classification is only available for scam or not_scam verdicts.');
  }

  const images = body.images;
  if (!Array.isArray(images) || images.length === 0) return badRequest(res, 'Provide 1–10 images.');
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

  const spec = isScam
    ? {
        labels: SCAM_TYPES,
        question: TYPE_QUESTION,
        displayLabels: TYPE_LABELS,
        steps: REMEDY_STEPS,
        fallback: NEXT_STEPS.scam,
        unknownNote: 'Could not confidently identify the scam type — general scam steps below.',
        decide: decideTypeOnce,
        decideMock: decideTypeMock,
        top: topType,
      }
    : {
        labels: MESSAGE_TYPES,
        question: MESSAGE_QUESTION,
        displayLabels: MESSAGE_LABELS,
        steps: MESSAGE_STEPS,
        fallback: NEXT_STEPS.not_scam,
        unknownNote: 'Could not confidently place this message — general guidance below.',
        decide: decideClassifyOnce,
        decideMock: decideClassifyMock,
        top: topMessage,
      };

  let attemptResult = null;
  let lastStatus = 0;
  if (cfg.mockMode) {
    attemptResult = await spec.decideMock(cfg, images);
  } else {
    if (!cfg.apiKey || cfg.apiKey.includes('REPLACE_ME')) {
      return upstreamBusy(res, 'Server is missing an OpenRouter key (or MOCK_MODE should be enabled).');
    }
    for (let attempt = 0; attempt < cfg.maxAttempts; attempt++) {
      const remaining = deadline - RESPONSE_RESERVE_MS - Date.now();
      if (remaining < cfg.minAttemptMs) break;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), Math.min(cfg.timeoutMs, remaining));
      let r;
      try {
        r = await spec.decide(cfg, images, { signal: ac.signal });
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
    return upstreamBusy(res, 'Classification timed out. Please try again.');
  }
  if (attemptResult.status !== 200 || !attemptResult.payload) {
    return upstreamBusy(res, `Analysis service busy (status ${lastStatus}). Please try again.`);
  }

  // strict parse; never invent a classification on a contract violation
  let parsed;
  try {
    parsed = parseDecision(attemptResult.payload, spec.labels, spec.question);
  } catch {
    await logRequest(cfg, { requestId, ts: new Date().toISOString(), nImages: images.length, verdict: 'remedy', error: 'unparseable response' });
    return upstreamBusy(res, 'Classification returned an unexpected result. Please try again.');
  }

  // refusal or abstention → null classification → generic steps
  const top = spec.top(parsed.probabilities);
  let classification = null;
  if (!parsed.refused) {
    if (top && top.value < cfg.abstentionThreshold) classification = null;
    else classification = parsed.label;
  }
  const topProb = top ? top.value : null;
  const note =
    classification === null ? spec.unknownNote : topProb !== null && topProb < 0.6 ? LOW_CONFIDENCE_NOTE : null;

  const costUsd = estimateCostUsd(attemptResult.usage, cfg.pricePerMInput);
  if (typeof costUsd === 'number') await addDailyCost(cfg, costUsd);
  await logRequest(cfg, {
    requestId,
    ts: new Date().toISOString(),
    nImages: images.length,
    verdict: 'remedy',
    kind: spec.question,
    classification,
    topProbability: topProb,
    costUsd,
    latencyMs: attemptResult.latencyMs,
    refused: parsed.refused,
    model: attemptResult.payload?.model || cfg.model,
  });

  return json(res, 200, {
    request_id: requestId,
    scam_type: isScam ? classification : null,
    message_type: isScam ? null : classification,
    label: classification ? spec.displayLabels[classification] : null,
    next_steps: classification ? spec.steps[classification] : spec.fallback,
    note,
    top_probability: topProb,
    disclaimer: DISCLAIMER,
    cost_usd: costUsd,
    model: attemptResult.payload?.model || cfg.model,
    mock: cfg.mockMode,
  });
}