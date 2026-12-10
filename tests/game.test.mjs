// Pure game-rule tests. No dependency on data/ — the real corpus is proprietary,
// gitignored, and checked by scripts/build-answers.mjs instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isCorrect,
  nameKey,
  normalizeName,
  pickRound,
  scoreRound,
  validateManifest,
} from '../src/game/logic.ts';

const seeded = (values) => {
  let index = 0;
  return () => values[index++ % values.length];
};

const item = (id, groundTruth = 'scam', count = 1) => ({
  id,
  ground_truth: groundTruth,
  screenshots: Array.from({ length: count }, (_, i) => `/data/${id}-${i + 1}.png`),
  screenshot_count: count,
});

const manifest = (items) => ({ version: 1, items });

test('pickRound returns the requested number of distinct ids', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const round = pickRound(ids, 3, seeded([0.1, 0.5, 0.9]));
  assert.equal(round.length, 3);
  assert.equal(new Set(round).size, 3);
  for (const id of round) assert.ok(ids.includes(id));
});

test('pickRound is deterministic for a seeded rng', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const first = pickRound(ids, 4, seeded([0.1, 0.7, 0.3, 0.9, 0.5]));
  const second = pickRound(ids, 4, seeded([0.1, 0.7, 0.3, 0.9, 0.5]));
  assert.deepEqual(first, second);
});

test('pickRound excludes ids (previous round)', () => {
  const round = pickRound(['a', 'b', 'c'], 2, Math.random, ['a']);
  assert.deepEqual([...round].sort(), ['b', 'c']);
});

test('pickRound throws when the pool is too small', () => {
  assert.throws(() => pickRound(['a'], 2), /Not enough items/);
});

test('normalizeName trims, collapses spaces, and caps at 40 characters', () => {
  assert.equal(normalizeName('  Ana   Cruz  '), 'Ana Cruz');
  assert.equal(normalizeName('x'.repeat(60)).length, 40);
});

test('nameKey is case- and space-insensitive', () => {
  assert.equal(nameKey('  Ana   Cruz '), 'ana cruz');
});

test('isCorrect compares the answer to ground truth', () => {
  assert.equal(isCorrect(item('real-001', 'scam'), 'scam'), true);
  assert.equal(isCorrect(item('real-001', 'scam'), 'not_scam'), false);
});

test('scoreRound counts correct answers', () => {
  const responses = [
    { id: 'a', answer: 'scam', correct: true, ms: 10 },
    { id: 'b', answer: 'not_scam', correct: false, ms: 20 },
    { id: 'c', answer: 'scam', correct: true, ms: 30 },
  ];
  assert.deepEqual(scoreRound(responses), { correct: 2, total: 3 });
});

test('validateManifest accepts a usable manifest', () => {
  assert.deepEqual(validateManifest(manifest([item('real-001'), item('real-002', 'not_scam', 2)])), []);
});

test('validateManifest reports duplicate ids, bad truth, and count mismatches', () => {
  const bad = manifest([
    item('real-001'),
    item('real-001'),
    { ...item('real-003'), ground_truth: 'legit' },
    { ...item('real-004'), screenshot_count: 3 },
    { ...item('real-005'), screenshots: [] },
  ]);
  const errors = validateManifest(bad);
  assert.ok(errors.some((error) => /duplicate item id/.test(error)));
  assert.ok(errors.some((error) => /invalid ground_truth/.test(error)));
  assert.ok(errors.some((error) => /screenshot_count/.test(error)));
  assert.ok(errors.some((error) => /no screenshots/.test(error)));
});

test('validateManifest rejects an empty manifest', () => {
  assert.deepEqual(validateManifest({ version: 1, items: [] }), ['manifest has no items']);
});
