// Pure verdict computation from a parsed Jev answer (SPEC.md §7.1, §7.2).
// Separated from the handler so it is unit-testable and identical on Vercel
// and locally.

import { applyAbstention, topProbability } from './_jev.js';

export const HIGH_CONF = 0.75;

// parsed = { label, probabilities, confidence, refused } from parseDecision.
export function computeVerdict(parsed, threshold) {
  if (parsed.refused) {
    return { verdict: 'invalid', topProbability: null, evidenceState: 'limited' };
  }
  if (parsed.probabilities) {
    const top = topProbability(parsed.probabilities);
    const verdict = applyAbstention(parsed.probabilities, threshold);
    const evidenceState =
      verdict === 'invalid' ? 'limited' : top.value >= HIGH_CONF ? 'high' : top.value >= threshold ? 'moderate' : 'limited';
    return { verdict, topProbability: top.value, evidenceState };
  }
  // Probabilities omitted (handoff §4 optional branch): trust the choice,
  // no numeric confidence. Never fabricate a probability.
  const verdict = parsed.label;
  return { verdict, topProbability: null, evidenceState: verdict === 'invalid' ? 'limited' : 'moderate' };
}
