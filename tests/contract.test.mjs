// Contract fidelity tests: the JS port must match evalgate/contract.py semantics
// exactly (handover §5/§7). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

import {
  LABELS, QUESTION_NAME, PROB_SUM_TOLERANCE, VERDICT_INSTRUCTIONS, LABEL_CRITERIA, ContractError,
} from '../api/_criteria.js';
import {
  parseDecision, applyAbstention, topProbability, estimateCostUsd,
  isRetryable, backoffSeconds, mockPayload, RETRYABLE_STATUS,
} from '../api/_jev.js';
import { computeVerdict, HIGH_CONF } from '../api/_verdict.js';

// ---- criteria must be byte-identical to the frozen study strings ----

test('criteria strings match the frozen study contract', () => {
  assert.deepEqual([...LABELS], ['scam', 'not_scam', 'invalid']);
  assert.equal(QUESTION_NAME, 'verdict');
  assert.equal(PROB_SUM_TOLERANCE, 1e-3);
  assert.equal(
    VERDICT_INSTRUCTIONS,
    'Classify the conversation shown in the screenshot(s). Choose exactly one verdict.'
  );
  assert.equal(
    LABEL_CRITERIA.scam,
    'The message attempts to defraud or steal money, credentials, or an OTP, ' +
    'or lures the recipient into a scam (fake bank/GCash/Maya alerts, parcel or ' +
    'toll fees, task/job or investment offers, impersonation, OTP requests).'
  );
  assert.equal(
    LABEL_CRITERIA.not_scam,
    'A legitimate message with no fraudulent intent, even if urgent or ' +
    'promotional: real notifications, genuine family messages, official ' +
    'notices, or benign discussion that quotes scam text.'
  );
  assert.equal(
    LABEL_CRITERIA.invalid,
    'Cannot be judged scam or not_scam from the image: not a message ' +
    'screenshot, unreadable, or genuinely ambiguous with insufficient evidence.'
  );
});

test('criteria strings still match evalgate/contract.py when the study repo is present', (t) => {
  const py = 'C:/Users/DELL/Documents/modus_decisions_gate/evalgate/contract.py';
  if (!existsSync(py)) return t.skip('study repo not on this machine');
  const src = readFileSync(py, 'utf8');

  // Extract VERDICT_INSTRUCTIONS from Python source.
  const viMatch = src.match(/VERDICT_INSTRUCTIONS\s*=\s*\(\s*"([^"]+)"\s*\)/);
  assert.ok(viMatch, 'could not find VERDICT_INSTRUCTIONS in contract.py');
  assert.equal(VERDICT_INSTRUCTIONS, viMatch[1], 'VERDICT_INSTRUCTIONS diverged from contract.py');

  // Extract each LABEL_CRITERIA entry — collect all string fragments between the
  // label key and the next label key (or closing brace), then concatenate.
  const labels = ['scam', 'not_scam', 'invalid'];
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    const nextLabel = labels[i + 1];
    const boundary = nextLabel ? `"${nextLabel}"` : '\\}';
    const re = new RegExp(`"${label}"\\s*:\\s*\\(([\\s\\S]*?)\\)\\s*,?\\s*(?=${boundary})`);
    const m = src.match(re);
    assert.ok(m, `could not find LABEL_CRITERIA["${label}"] in contract.py`);
    const fragments = [...m[1].matchAll(/"([^"]+)"/g)].map((f) => f[1]);
    const pyString = fragments.join('');
    assert.equal(LABEL_CRITERIA[label], pyString, `LABEL_CRITERIA["${label}"] diverged from contract.py`);
  }
});

// ---- parseDecision branches ----

const goodProbs = { scam: 0.82, not_scam: 0.12, invalid: 0.06 };

test('parse: full choice answer', () => {
  const out = parseDecision({ answers: { verdict: { type: 'choice', choice: 'scam', probabilities: goodProbs, confidence: 0.7 } } });
  assert.deepEqual(out, { label: 'scam', probabilities: goodProbs, confidence: 0.7, refused: false });
});

test('parse: choice without probabilities/confidence (optional branch)', () => {
  const out = parseDecision({ answers: { verdict: { type: 'choice', choice: 'not_scam' } } });
  assert.deepEqual(out, { label: 'not_scam', probabilities: null, confidence: null, refused: false });
});

test('parse: refusal maps to invalid', () => {
  const out = parseDecision({ answers: { verdict: { type: 'refusal' } } });
  assert.deepEqual(out, { label: 'invalid', probabilities: null, confidence: null, refused: true });
});

test('parse: malformed answers all raise ContractError', () => {
  const bad = [
    null,
    {},
    { answers: {} },
    { answers: { verdict: { type: 'essay', choice: 'scam' } } },
    { answers: { verdict: { type: 'choice', choice: 'maybe_scam' } } },
    { answers: { verdict: { type: 'choice', choice: 'scam', probabilities: {} } } },
    { answers: { verdict: { type: 'choice', choice: 'scam', probabilities: { scam: 0.5, not_scam: 0.5 } } } }, // label set mismatch
    { answers: { verdict: { type: 'choice', choice: 'scam', probabilities: { scam: 0.9, not_scam: 0.5, invalid: 0.1 } } } }, // sum 1.5
    { answers: { verdict: { type: 'choice', choice: 'scam', probabilities: { scam: 1.2, not_scam: -0.1, invalid: -0.1 } } } }, // out of [0,1]
    { answers: { verdict: { type: 'choice', choice: 'scam', probabilities: { scam: true, not_scam: 0.4, invalid: 0.5 } } } }, // boolean prob
    { answers: { verdict: { type: 'choice', choice: 'scam', confidence: 1.5 } } },
    { answers: { verdict: { type: 'choice', choice: 'scam', confidence: 'high' } } },
  ];
  for (const payload of bad) {
    assert.throws(() => parseDecision(payload), ContractError, `should throw: ${JSON.stringify(payload)}`);
  }
});

test('parse: probability sum tolerance 1e-3', () => {
  const withinTol = { scam: 0.3337, not_scam: 0.3333, invalid: 0.3333 }; // sum = 1.0003
  const out = parseDecision({ answers: { verdict: { type: 'choice', choice: 'scam', probabilities: withinTol } } });
  assert.equal(out.label, 'scam');
  const beyondTol = { scam: 0.35, not_scam: 0.33, invalid: 0.33 }; // sum = 1.01
  assert.throws(
    () => parseDecision({ answers: { verdict: { type: 'choice', choice: 'scam', probabilities: beyondTol } } }),
    ContractError
  );
});

// ---- abstention boundaries ----

test('applyAbstention: 0.499 / 0.5 / 0.501 at threshold 0.5', () => {
  const mk = (scam) => ({ scam, not_scam: (1 - scam) * 0.6, invalid: (1 - scam) * 0.4 });
  assert.equal(applyAbstention(mk(0.499), 0.5), 'invalid');
  assert.equal(applyAbstention(mk(0.5), 0.5), 'scam');
  assert.equal(applyAbstention(mk(0.501), 0.5), 'scam');
  assert.throws(() => applyAbstention(mk(0.9), 1.5));
});

test('topProbability picks argmax', () => {
  assert.deepEqual(topProbability(goodProbs), { label: 'scam', value: 0.82 });
  assert.equal(topProbability(null), null);
});

// ---- computeVerdict ----

test('computeVerdict: refused → invalid/limited', () => {
  const out = computeVerdict({ label: 'invalid', probabilities: null, confidence: null, refused: true }, 0.5);
  assert.deepEqual(out, { verdict: 'invalid', topProbability: null, evidenceState: 'limited' });
});

test('computeVerdict: probability bands', () => {
  const high = computeVerdict({ label: 'scam', probabilities: { scam: 0.82, not_scam: 0.12, invalid: 0.06 }, refused: false }, 0.5);
  assert.equal(high.verdict, 'scam');
  assert.equal(high.evidenceState, 'high');

  const moderate = computeVerdict({ label: 'scam', probabilities: { scam: 0.6, not_scam: 0.25, invalid: 0.15 }, refused: false }, 0.5);
  assert.equal(moderate.verdict, 'scam');
  assert.equal(moderate.evidenceState, 'moderate');

  const abstain = computeVerdict({ label: 'scam', probabilities: { scam: 0.45, not_scam: 0.4, invalid: 0.15 }, refused: false }, 0.5);
  assert.equal(abstain.verdict, 'invalid');
  assert.equal(abstain.evidenceState, 'limited');
  assert.equal(abstain.topProbability, 0.45);
});

test('computeVerdict: no probabilities → trust choice, never fabricate a number', () => {
  const out = computeVerdict({ label: 'scam', probabilities: null, confidence: null, refused: false }, 0.5);
  assert.deepEqual(out, { verdict: 'scam', topProbability: null, evidenceState: 'moderate' });
  const inv = computeVerdict({ label: 'invalid', probabilities: null, confidence: null, refused: false }, 0.5);
  assert.equal(inv.evidenceState, 'limited');
  assert.ok(HIGH_CONF === 0.75);
});

// ---- cost + retry policy ----

test('estimateCostUsd: measured cost wins, token fallback, null when neither', () => {
  assert.equal(estimateCostUsd({ cost: 0.000110964, input_tokens: 2642 }), 0.00011096);
  assert.equal(estimateCostUsd({ input_tokens: 2642 }), Math.round((2642 / 1e6) * 0.042 * 1e8) / 1e8);
  assert.equal(estimateCostUsd({ prompt_tokens: 1000 }), Math.round((1000 / 1e6) * 0.042 * 1e8) / 1e8);
  assert.equal(estimateCostUsd({}), null);
  assert.equal(estimateCostUsd(null), null);
});

test('retry policy matches runlog.py', () => {
  assert.deepEqual([...RETRYABLE_STATUS], [429, 500, 502, 503, 504, 529]);
  for (const s of [429, 500, 502, 503, 504, 529]) assert.equal(isRetryable(s), true);
  for (const s of [400, 401, 403, 404, 413, 200]) assert.equal(isRetryable(s), false);
  assert.equal(backoffSeconds(1), 2);
  assert.equal(backoffSeconds(2), 4);
  assert.equal(backoffSeconds(3), 8);
});

// ---- mock payloads: every branch must survive its own pipeline ----

test('mockPayload branches parse+compute consistently', () => {
  const expect = {
    scam: 'scam', not_scam: 'not_scam', invalid: 'invalid',
    lowconf: 'invalid', refusal: 'invalid', noprob: 'scam',
  };
  for (const [kind, verdict] of Object.entries(expect)) {
    const parsed = parseDecision(mockPayload(kind));
    const out = computeVerdict(parsed, 0.5);
    assert.equal(out.verdict, verdict, `kind=${kind}`);
  }
  assert.throws(() => parseDecision(mockPayload('malformed')), ContractError);
});
