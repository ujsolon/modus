// Server-side config from environment. The OpenRouter key is server-only and
// must never be sent to the browser (SPEC.md §9).
// Canonical arm-neutral names (2026-11-29 rename; legacy JEV_*/MOCK_JEV aliases
// removed after production and preview envs were migrated).

import { resolveModel } from './_models.js';

function bool(v, def = false) {
  if (v === undefined || v === null || v === '') return def;
  return v === '1' || v === 'true' || v === 'yes';
}
function num(v, def) {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : def;
}

export function getConfig(env = process.env) {
  const { model, modelError } = resolveModel(env);
  return {
    // Default to mock so local runs never bill accidentally.
    mockMode: bool(env.MOCK_MODE, true),
    mockVerdict: (env.MOCK_VERDICT || 'scam').toLowerCase(),
    mockScamType: (env.MOCK_SCAM_TYPE || 'investment').toLowerCase(),
    mockMessageType: (env.MOCK_MESSAGE_TYPE || 'personal').toLowerCase(),
    apiKey: env.OPENROUTER_API_KEY || '',
    model,
    modelError,
    baseUrl: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api',
    abstentionThreshold: num(env.ABSTENTION_THRESHOLD, 0.5),
    dailyCostCapUsd: num(env.DAILY_COST_CAP_USD, 5),
    maxAttempts: num(env.PROVIDER_MAX_ATTEMPTS, 3),
    timeoutMs: num(env.PROVIDER_TIMEOUT_MS, 60000),
    // Total wall-clock budget inside the serverless function. Must stay under
    // vercel.json maxDuration (60s) with headroom for response handling.
    functionBudgetMs: num(env.FUNCTION_BUDGET_MS, 55000),
    // Reserve for the OCR redaction backstop; the provider loop gets what's left.
    ocrBudgetMs: num(env.OCR_BUDGET_MS, 15000),
    // An attempt is only started if at least this much budget remains.
    minAttemptMs: num(env.MIN_ATTEMPT_MS, 5000),
    // Fallback cost estimate when the provider omits usage.cost (per M input tokens).
    pricePerMInput: num(env.MODEL_PRICE_PER_M_INPUT, 0.042),
    backstopEnabled: bool(env.REDACTION_BACKSTOP_ENABLED, false),
    tier2Enabled: bool(env.TIER2_ENABLED, false),
    tier2Model: env.TIER2_MODEL || '',
    redisUrl: env.UPSTASH_REDIS_REST_URL || '',
    redisToken: env.UPSTASH_REDIS_REST_TOKEN || '',
    port: num(env.PORT, 3000),
  };
}