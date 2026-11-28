// MODEL_ARM keyword → OpenRouter decision-arm slug (PRD §7.2; pasya-scam S1).
// Only decision arms are switchable: the app speaks /alpha/decisions exclusively.
// The three chat benchmark arms (luna-text, qwen, control) would need a
// chat-completions adapter the app does not have — they are rejected loudly.

export const MODEL_ARMS = Object.freeze({
  decider: 'perplexity/pplx-decider-v1.3:free',
  decider12: 'perplexity/pplx-decider-v1.2',
  luna: 'openai/gpt-6-luna-decisions',
  jev: 'typesafe/jev-1.14',
  msdec: 'microsoft/microsoft-decision-1.1',
  gemini: 'google/gemini-decision-1',
});

export const CHAT_ARMS = Object.freeze(['luna-text', 'qwen', 'control']);

// MODEL_ARM wins when set; MODEL_SLUG stays as an escape hatch for arbitrary
// slugs (legacy alias: JEV_MODEL). An unknown or chat keyword is a config error,
// never a silent fallback.
export function resolveModel(env) {
  const arm = (env.MODEL_ARM || '').trim().toLowerCase();
  if (!arm) return { model: env.MODEL_SLUG || env.JEV_MODEL || 'typesafe/jev-1.14', modelError: null };
  if (MODEL_ARMS[arm]) return { model: MODEL_ARMS[arm], modelError: null };
  const known = Object.keys(MODEL_ARMS).join(', ');
  if (CHAT_ARMS.includes(arm)) {
    return {
      model: '',
      modelError: `MODEL_ARM "${arm}" is a chat arm; the app serves decision arms only (${known}).`,
    };
  }
  return { model: '', modelError: `Unknown MODEL_ARM "${arm}". Known arms: ${known}.` };
}