// Server-side config from environment. The OpenRouter key is server-only and
// must never be sent to the browser (SPEC.md §9).

function bool(v, def = false) {
  if (v === undefined || v === null || v === '') return def;
  return v === '1' || v === 'true' || v === 'yes';
}
function num(v, def) {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : def;
}

export function getConfig(env = process.env) {
  return {
    mockJev: bool(env.MOCK_JEV, true), // default to mock so local runs never bill accidentally
    mockVerdict: (env.MOCK_VERDICT || 'scam').toLowerCase(),
    mockScamType: (env.MOCK_SCAM_TYPE || 'investment').toLowerCase(),
    mockMessageType: (env.MOCK_MESSAGE_TYPE || 'personal').toLowerCase(),
    apiKey: env.OPENROUTER_API_KEY || '',
    model: env.JEV_MODEL || 'typesafe/jev-1.14',
    baseUrl: env.JEV_BASE_URL || 'https://openrouter.ai/api',
    abstentionThreshold: num(env.ABSTENTION_THRESHOLD, 0.5),
    dailyCostCapUsd: num(env.DAILY_COST_CAP_USD, 5),
    maxAttempts: num(env.JEV_MAX_ATTEMPTS, 3),
    timeoutMs: num(env.JEV_TIMEOUT_MS, 60000),
    // Total wall-clock budget inside the serverless function. Must stay under
    // vercel.json maxDuration (60s) with headroom for response handling.
    functionBudgetMs: num(env.FUNCTION_BUDGET_MS, 55000),
    // Reserve for the OCR redaction backstop; the provider loop gets what's left.
    ocrBudgetMs: num(env.OCR_BUDGET_MS, 15000),
    // An attempt is only started if at least this much budget remains.
    minAttemptMs: num(env.MIN_ATTEMPT_MS, 5000),
    pricePerMInput: num(env.JEV_PRICE_PER_M_INPUT, 0.042),
    backstopEnabled: bool(env.REDACTION_BACKSTOP_ENABLED, false),
    tier2Enabled: bool(env.TIER2_ENABLED, false),
    tier2Model: env.TIER2_MODEL || '',
    redisUrl: env.UPSTASH_REDIS_REST_URL || '',
    redisToken: env.UPSTASH_REDIS_REST_TOKEN || '',
    port: num(env.PORT, 3000),
  };
}
