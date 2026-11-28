// OpenRouter Jev Decisions adapter — TS/JS port of
// modus_decisions_gate/evalgate/jev.py + contract.py + runlog.py.
// Contract verified against the live API on 2026-11-10 (handoff §1–§7).
// Do not change the request/response shape without new evidence.

import {
  LABELS,
  QUESTION_NAME,
  PROB_SUM_TOLERANCE,
  VERDICT_INSTRUCTIONS,
  LABEL_CRITERIA,
  ContractError,
} from './_criteria.js';

export const DECISIONS_ROUTE = '/alpha/decisions';
export const RETRYABLE_STATUS = Object.freeze([429, 500, 502, 503, 504, 529]);

// ---- request building (images-only for product Tier-1 — handoff §2 D5) ----

// Accepts already-preprocessed data URLs: "data:image/png;base64,..." etc.
// Rejects non-PNG/JPEG (handoff §3). Order of the array = chronological order.
export function assertDataUrl(url) {
  if (typeof url !== 'string') throw new ContractError('image is not a string data URL');
  const m = /^data:(image\/png|image\/jpeg);base64,/.exec(url);
  if (!m) throw new ContractError('Jev accepts only PNG/JPEG data URLs');
  return m[1];
}

export function buildRequest(model, imageDataUrls) {
  const state = imageDataUrls.map((url) => {
    assertDataUrl(url);
    return { type: 'image_url', image_url: { url } };
  });
  const criteria = {};
  for (const label of LABELS) criteria[label] = LABEL_CRITERIA[label];
  return {
    model,
    state,
    questions: {
      [QUESTION_NAME]: {
        type: 'choice',
        instructions: VERDICT_INSTRUCTIONS,
        criteria,
      },
    },
  };
}

// ---- strict parser (faithful port of contract.parse_decision) ----

function checkProbability(label, p) {
  if (typeof p === 'boolean' || typeof p !== 'number' || !Number.isFinite(p)) {
    throw new ContractError(`probability for '${label}' not numeric: ${p}`);
  }
  if (p < 0 || p > 1) {
    throw new ContractError(`probability for '${label}' out of [0,1]: ${p}`);
  }
}

export function parseDecision(payload, labels = LABELS, question = QUESTION_NAME) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ContractError('response is not a JSON object');
  }
  const answers = payload.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new ContractError("missing 'answers' object");
  }
  const answer = answers[question];
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    throw new ContractError(`missing answer for question '${question}'`);
  }

  const atype = answer.type;
  if (atype === 'refusal') {
    return { label: 'invalid', probabilities: null, confidence: null, refused: true };
  }
  if (atype !== 'choice') {
    throw new ContractError(`unexpected answer type '${atype}' (expected 'choice' or 'refusal')`);
  }

  const choice = answer.choice;
  if (!labels.includes(choice)) {
    throw new ContractError(`unexpected choice label '${choice}'`);
  }

  let probs = null;
  const probsRaw = answer.probabilities;
  if (probsRaw !== undefined && probsRaw !== null) {
    if (typeof probsRaw !== 'object' || Array.isArray(probsRaw) || Object.keys(probsRaw).length === 0) {
      throw new ContractError("'probabilities' is not a non-empty object");
    }
    probs = {};
    for (const [label, p] of Object.entries(probsRaw)) {
      if (!labels.includes(label)) throw new ContractError(`unexpected probability label '${label}'`);
      checkProbability(label, p);
      probs[label] = Number(p);
    }
    const gotSet = Object.keys(probs).sort().join(',');
    const wantSet = [...labels].sort().join(',');
    if (gotSet !== wantSet) {
      throw new ContractError(`probability label set mismatch: got [${gotSet}], expected [${wantSet}]`);
    }
    const total = Object.values(probs).reduce((a, b) => a + b, 0);
    if (Math.abs(total - 1.0) > PROB_SUM_TOLERANCE) {
      throw new ContractError(`probabilities sum to ${total}, expected 1.0`);
    }
  }

  let confidence = null;
  const cRaw = answer.confidence;
  if (cRaw !== undefined && cRaw !== null) {
    if (typeof cRaw === 'boolean' || typeof cRaw !== 'number' || !Number.isFinite(cRaw) || cRaw < 0 || cRaw > 1) {
      throw new ContractError(`confidence not a number in [0,1]: ${cRaw}`);
    }
    confidence = Number(cRaw);
  }

  return { label: choice, probabilities: probs, confidence, refused: false };
}

// ---- abstention (faithful port of contract.apply_abstention) ----

export function applyAbstention(probabilities, threshold) {
  if (!(threshold >= 0 && threshold <= 1)) throw new Error('threshold must be in [0,1]');
  let top = LABELS[0];
  for (const label of LABELS) if (probabilities[label] > probabilities[top]) top = label;
  return probabilities[top] >= threshold ? top : 'invalid';
}

export function topProbability(probabilities) {
  if (!probabilities) return null;
  let top = LABELS[0];
  for (const label of LABELS) if (probabilities[label] > probabilities[top]) top = label;
  return { label: top, value: probabilities[top] };
}

// ---- cost (faithful port of jev.estimate_cost_usd) ----

export function estimateCostUsd(usage, pricePerMInput = 0.042) {
  if (!usage || typeof usage !== 'object') return null;
  const cost = usage.cost;
  if (typeof cost === 'number' && Number.isFinite(cost)) return Math.round(cost * 1e8) / 1e8;
  let tokens = usage.input_tokens;
  if (tokens === undefined || tokens === null) tokens = usage.prompt_tokens;
  if (tokens === undefined || tokens === null) return null;
  return Math.round((tokens / 1e6) * pricePerMInput * 1e8) / 1e8;
}

// ---- retry policy (faithful port of runlog.py) ----

export function isRetryable(status) {
  return RETRYABLE_STATUS.includes(status);
}
export function backoffSeconds(attempt) {
  return 2 ** attempt; // attempt is 0-based: 1s, 2s, 4s...
}

// ---- transport: one attempt (caller owns retry policy) ----

export function decisionsUrl(baseUrl) {
  return baseUrl.replace(/\/+$/, '') + DECISIONS_ROUTE;
}

// Real single attempt against OpenRouter. Transport errors propagate.
export async function decideOnce(cfg, imageDataUrls, { fetchImpl = fetch, signal } = {}) {
  const body = buildRequest(cfg.model, imageDataUrls);
  const t0 = Date.now();
  let resp;
  try {
    resp = await fetchImpl(decisionsUrl(cfg.baseUrl), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    // Network error / abort — treat like a timeout (billing_ambiguous upstream).
    return { status: 0, payload: null, requestId: null, latencyMs: Date.now() - t0, usage: {}, transportError: String(e?.message || e) };
  }
  const latencyMs = Date.now() - t0;
  let payload = null;
  try {
    payload = await resp.json();
  } catch {
    payload = null;
  }
  const requestId =
    resp.headers?.get?.('x-request-id') || resp.headers?.get?.('request-id') || payload?.id || null;
  const usage = payload?.usage || {};
  return { status: resp.status, payload, requestId, latencyMs, usage };
}

// ---- mock path (MOCK_MODE=1) — exercises the full parse/abstention pipeline
// with no key and no billing. MOCK_VERDICT selects the branch under test. ----

export function mockPayload(kind = 'scam') {
  const answers = { [QUESTION_NAME]: {} };
  switch (kind) {
    case 'not_scam':
      answers[QUESTION_NAME] = { type: 'choice', choice: 'not_scam', probabilities: { scam: 0.1, not_scam: 0.85, invalid: 0.05 }, confidence: 0.75 };
      break;
    case 'invalid':
      answers[QUESTION_NAME] = { type: 'choice', choice: 'invalid', probabilities: { scam: 0.2, not_scam: 0.2, invalid: 0.6 }, confidence: 0.4 };
      break;
    case 'lowconf': // top prob 0.45 < 0.5 → abstention maps to invalid
      answers[QUESTION_NAME] = { type: 'choice', choice: 'scam', probabilities: { scam: 0.45, not_scam: 0.4, invalid: 0.15 }, confidence: 0.2 };
      break;
    case 'refusal':
      answers[QUESTION_NAME] = { type: 'refusal' };
      break;
    case 'noprob': // choice present, probabilities omitted (handoff §4 optional branch)
      answers[QUESTION_NAME] = { type: 'choice', choice: 'scam' };
      break;
    case 'malformed': // triggers ContractError → 502-class "try again"
      answers[QUESTION_NAME] = { type: 'choice', choice: 'maybe_scam' };
      break;
    case 'scam':
    default:
      answers[QUESTION_NAME] = { type: 'choice', choice: 'scam', probabilities: { scam: 0.82, not_scam: 0.12, invalid: 0.06 }, confidence: 0.7 };
      break;
  }
  const nImages = 1; // not known here; caller logs real count
  return {
    id: `mock-${Math.random().toString(16).slice(2, 10)}`,
    model: 'typesafe/jev-1.14-mock',
    answers,
    usage: { input_tokens: 440 + 1101 * nImages, output_tokens: 0, cost: (440 + 1101 * nImages) / 1e6 * 0.042, is_byok: false },
  };
}

export async function decideMock(cfg, imageDataUrls) {
  const payload = mockPayload(cfg.mockVerdict);
  // reflect the configured arm so mock responses show which model they simulate
  payload.model = `${cfg.model}-mock`;
  // fix usage.cost to reflect the actual image count for realistic cost logging
  const n = imageDataUrls.length;
  const tokens = 440 + 1101 * n;
  payload.usage.input_tokens = tokens;
  payload.usage.cost = Math.round((tokens / 1e6) * cfg.pricePerMInput * 1e8) / 1e8;
  return { status: 200, payload, requestId: payload.id, latencyMs: 5, usage: payload.usage };
}

export { ContractError };
