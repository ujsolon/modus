// API handler tests: /api/check, /api/explain, /api/feedback.
// Uses mock mode (MOCK_MODE=1) — no real API calls, no billing.
// Run: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import checkHandler from '../api/check.js';
import explainHandler from '../api/explain.js';
import feedbackHandler from '../api/feedback.js';
import remedyHandler from '../api/remedy.js';
import { buildTypeRequest, SCAM_TYPES, TYPE_QUESTION } from '../api/_remedy.js';
import { buildClassifyRequest, MESSAGE_TYPES, MESSAGE_QUESTION } from '../api/_classify.js';
import { NEXT_STEPS } from '../api/_templates.js';
import { resolveModel, MODEL_ARMS, CHAT_ARMS } from '../api/_models.js';
import { getConfig } from '../api/_env.js';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12P4DwQACfsB/eRkLQ0AAAAASUVORK5CYII=';

function makeRes() {
  return {
    statusCode: 0,
    body: null,
    status(n) { this.statusCode = n; return this; },
    json(obj) { this.body = obj; return this; },
  };
}

function makeReq(body, method = 'POST') {
  return { method, body };
}

const validConsent = { provider_transmission: true };

function setEnv(overrides = {}) {
  process.env.MOCK_MODE = '1';
  process.env.MOCK_VERDICT = overrides.mockVerdict || 'scam';
  process.env.MOCK_SCAM_TYPE = overrides.mockScamType || 'investment';
  process.env.MOCK_MESSAGE_TYPE = overrides.mockMessageType || 'personal';
  process.env.DAILY_COST_CAP_USD = overrides.costCap || '5';
  process.env.REDACTION_BACKSTOP_ENABLED = overrides.backstop || '0';
  process.env.TIER2_ENABLED = overrides.tier2 || '0';
  if (overrides.modelArm) process.env.MODEL_ARM = overrides.modelArm;
  else delete process.env.MODEL_ARM;
  if (overrides.modelSlug) process.env.MODEL_SLUG = overrides.modelSlug;
  else delete process.env.MODEL_SLUG;
  delete process.env.MOCK_JEV;
  delete process.env.JEV_MODEL;
  if (overrides.apiKey) process.env.OPENROUTER_API_KEY = overrides.apiKey;
  else delete process.env.OPENROUTER_API_KEY;
}

beforeEach(() => {
  process.env.MOCK_MODE = '1';
  process.env.MOCK_VERDICT = 'scam';
  process.env.MOCK_SCAM_TYPE = 'investment';
  process.env.MOCK_MESSAGE_TYPE = 'personal';
  process.env.DAILY_COST_CAP_USD = '5';
  process.env.REDACTION_BACKSTOP_ENABLED = '0';
  process.env.TIER2_ENABLED = '0';
  delete process.env.MODEL_ARM;
  delete process.env.MODEL_SLUG;
  delete process.env.MOCK_JEV;
  delete process.env.JEV_MODEL;
  delete process.env.OPENROUTER_API_KEY;
});

// ---- /api/check: input validation ----

test('check: rejects non-POST', async () => {
  setEnv();
  const res = makeRes();
  await checkHandler(makeReq({}, 'GET'), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, 'bad_request');
});

test('check: rejects missing body', async () => {
  setEnv();
  const res = makeRes();
  await checkHandler(makeReq(null), res);
  assert.equal(res.statusCode, 400);
});

test('check: rejects no images', async () => {
  setEnv();
  const res = makeRes();
  await checkHandler(makeReq({ images: [], consent: validConsent }), res);
  assert.equal(res.statusCode, 400);
});

test('check: rejects more than 10 images', async () => {
  setEnv();
  const res = makeRes();
  const images = Array(11).fill(TINY_PNG);
  await checkHandler(makeReq({ images, consent: validConsent }), res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /At most 10/);
});

test('check: accepts 10 images (2026-11-24 limit decision)', async () => {
  setEnv();
  const res = makeRes();
  const images = Array(10).fill(TINY_PNG);
  await checkHandler(makeReq({ images, consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'scam');
});

test('check: rejects non-PNG/JPEG data URL', async () => {
  setEnv();
  const res = makeRes();
  const badUrl = 'data:image/webp;base64,UklGRlYAAABXQVZF';
  await checkHandler(makeReq({ images: [badUrl], consent: validConsent }), res);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error.code, 'image_constraint');
});

test('check: rejects oversized image (>16 MiB decoded)', async () => {
  setEnv();
  const res = makeRes();
  const bigB64 = 'A'.repeat(Math.ceil((17 * 1024 * 1024 * 4) / 3));
  const bigUrl = `data:image/png;base64,${bigB64}`;
  await checkHandler(makeReq({ images: [bigUrl], consent: validConsent }), res);
  assert.equal(res.statusCode, 422);
  assert.match(res.body.error.message, /16 MiB/);
});

// ---- /api/check: consent ----

test('check: rejects missing consent', async () => {
  setEnv();
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG] }), res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /consent/i);
});

test('check: rejects wrong consent shape', async () => {
  setEnv();
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: { provider_transmission: false } }), res);
  assert.equal(res.statusCode, 400);
});

test('check: rejects consent with wrong type', async () => {
  setEnv();
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: { provider_transmission: 'yes' } }), res);
  assert.equal(res.statusCode, 400);
});

// ---- /api/check: daily cost cap ----

test('check: returns 503 when daily cost cap is reached', async () => {
  setEnv({ costCap: '0' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, 'daily_limit');
});

// ---- /api/check: mock verdict pipeline ----

test('check: scam verdict — correct response shape', async () => {
  setEnv({ mockVerdict: 'scam' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  const b = res.body;
  assert.equal(b.verdict, 'scam');
  assert.equal(typeof b.request_id, 'string');
  assert.equal(b.evidence_state, 'high');
  assert.ok(Array.isArray(b.next_steps));
  assert.ok(b.next_steps.length >= 2);
  assert.equal(typeof b.disclaimer, 'string');
  assert.equal(b.mock, true);
  assert.equal(b.limitation, null);
  assert.ok(b.top_probability >= 0);
});

test('check: not_scam verdict — includes limitation', async () => {
  setEnv({ mockVerdict: 'not_scam' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'not_scam');
  assert.equal(typeof res.body.limitation, 'string');
  assert.ok(res.body.limitation.length > 0);
});

test('check: invalid verdict', async () => {
  setEnv({ mockVerdict: 'invalid' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'invalid');
  assert.deepEqual(res.body.next_steps, [
    'Add more screenshots so we can see the full conversation.',
    'Include earlier messages that led up to this one.',
    'Re-take any blurry or cropped screenshots.',
  ]);
});

test('check: lowconf verdict → abstention maps to invalid', async () => {
  setEnv({ mockVerdict: 'lowconf' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'invalid');
  assert.equal(res.body.evidence_state, 'limited');
});

test('check: refusal verdict → invalid', async () => {
  setEnv({ mockVerdict: 'refusal' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'invalid');
  assert.equal(res.body.evidence_state, 'limited');
});

test('check: multi-image request works', async () => {
  setEnv({ mockVerdict: 'scam' });
  const res = makeRes();
  const images = [TINY_PNG, TINY_PNG, TINY_PNG];
  await checkHandler(makeReq({ images, consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'scam');
  assert.ok(typeof res.body.cost_usd === 'number');
  assert.ok(res.body.cost_usd > 0);
});

// ---- /api/check: redaction backstop ----

test('check: redaction unavailable without ack → 422', async () => {
  setEnv({ backstop: '1' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error.code, 'redaction_unavailable');
});

test('check: redaction unavailable with ack → proceeds', async () => {
  setEnv({ backstop: '1' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent, redaction_ack: true }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, 'scam');
});

// ---- /api/explain ----

test('explain: rejects non-POST', async () => {
  setEnv();
  const res = makeRes();
  await explainHandler(makeReq({}, 'GET'), res);
  assert.equal(res.statusCode, 400);
});

test('explain: disabled tier-2 returns static explanation for scam', async () => {
  setEnv({ tier2: '0' });
  const res = makeRes();
  await explainHandler(makeReq({ verdict: 'scam', images: [TINY_PNG] }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.static, true);
  assert.ok(Array.isArray(res.body.red_flags));
  assert.ok(res.body.red_flags.length >= 2);
  assert.equal(typeof res.body.disclaimer, 'string');
});

test('explain: disabled tier-2 rejects non-scam verdict', async () => {
  setEnv({ tier2: '0' });
  const res = makeRes();
  await explainHandler(makeReq({ verdict: 'not_scam' }), res);
  assert.equal(res.statusCode, 400);
});

// ---- /api/feedback ----

test('feedback: accepts valid feedback', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ request_id: 'test-123', helpful: true, verdict: 'scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
});

test('feedback: rejects missing request_id', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ helpful: true }), res);
  assert.equal(res.statusCode, 400);
});

test('feedback: rejects missing helpful field', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ request_id: 'test-123' }), res);
  assert.equal(res.statusCode, 400);
});

test('feedback: rejects non-boolean helpful', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ request_id: 'test-123', helpful: 'yes' }), res);
  assert.equal(res.statusCode, 400);
});

// ---- /api/remedy (scam-type lookup; mock mode, no billing) ----

test('remedy: rejects non-POST', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq({}, 'GET'), res);
  assert.equal(res.statusCode, 400);
});

test('remedy: rejects missing body', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq(null), res);
  assert.equal(res.statusCode, 400);
});

test('remedy: rejects invalid verdict', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'invalid' }), res);
  assert.equal(res.statusCode, 400);
});

test('remedy: rejects missing images', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq({ verdict: 'scam' }), res);
  assert.equal(res.statusCode, 400);
});

test('remedy: rejects non-PNG/JPEG data URL', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq({ images: ['data:image/webp;base64,UklGRlYAAABXQVZF'], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error.code, 'image_constraint');
});

test('remedy: mock default returns investment type with remedy steps', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.scam_type, 'investment');
  assert.equal(res.body.label, 'Investment scam');
  assert.ok(Array.isArray(res.body.next_steps));
  assert.ok(res.body.next_steps.length >= 3);
  assert.equal(res.body.mock, true);
  assert.equal(res.body.note, null);
  assert.equal(typeof res.body.disclaimer, 'string');
});

test('remedy: MOCK_SCAM_TYPE selects the type and its own steps', async () => {
  setEnv({ mockScamType: 'phishing' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.scam_type, 'phishing');
  assert.equal(res.body.label, 'Phishing scam');
  assert.ok(res.body.next_steps.some((s) => /OTP|password/i.test(s)));
});

test('remedy: refusal falls back to generic scam steps with a note', async () => {
  setEnv({ mockScamType: 'refusal' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.scam_type, null);
  assert.equal(res.body.label, null);
  assert.deepEqual(res.body.next_steps, NEXT_STEPS.scam);
  assert.match(res.body.note, /general scam steps/i);
});

test('remedy: low confidence abstains to generic scam steps', async () => {
  setEnv({ mockScamType: 'lowconf' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.scam_type, null);
  assert.deepEqual(res.body.next_steps, NEXT_STEPS.scam);
});

test('remedy: other type keeps a label but uses generic scam steps', async () => {
  setEnv({ mockScamType: 'other' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.scam_type, 'other');
  assert.equal(res.body.label, 'Scam (type unclear)');
  assert.deepEqual(res.body.next_steps, NEXT_STEPS.scam);
});

test('remedy: daily cost cap returns 503', async () => {
  setEnv({ costCap: '0' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, 'daily_limit');
});

test('remedy: type request carries only the type question (verdict contract untouched)', () => {
  const req = buildTypeRequest('test-model', [TINY_PNG]);
  assert.deepEqual(Object.keys(req.questions), [TYPE_QUESTION]);
  assert.equal(req.questions[TYPE_QUESTION].type, 'choice');
  assert.deepEqual(Object.keys(req.questions[TYPE_QUESTION].criteria).sort(), [...SCAM_TYPES].sort());
  assert.equal(SCAM_TYPES.length, 13);
});

// ---- /api/remedy: not_scam message classification ----

test('remedy: not_scam mock default returns personal message type', async () => {
  setEnv();
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'not_scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message_type, 'personal');
  assert.equal(res.body.scam_type, null);
  assert.equal(res.body.label, 'Personal message');
  assert.ok(Array.isArray(res.body.next_steps));
  assert.ok(res.body.next_steps.length >= 2);
  assert.equal(res.body.mock, true);
});

test('remedy: MOCK_MESSAGE_TYPE selects the message type and its own copy', async () => {
  setEnv({ mockMessageType: 'delivery' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'not_scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message_type, 'delivery');
  assert.equal(res.body.label, 'Delivery update');
  assert.ok(res.body.next_steps.some((s) => /courier/i.test(s)));
});

test('remedy: not_scam refusal falls back to generic not_scam steps', async () => {
  setEnv({ mockMessageType: 'refusal' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'not_scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message_type, null);
  assert.equal(res.body.label, null);
  assert.deepEqual(res.body.next_steps, NEXT_STEPS.not_scam);
  assert.match(res.body.note, /general guidance/i);
});

test('remedy: not_scam low confidence abstains to generic steps', async () => {
  setEnv({ mockMessageType: 'lowconf' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'not_scam' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message_type, null);
  assert.deepEqual(res.body.next_steps, NEXT_STEPS.not_scam);
});

test('remedy: classify request carries only the message question', () => {
  const req = buildClassifyRequest('test-model', [TINY_PNG]);
  assert.deepEqual(Object.keys(req.questions), [MESSAGE_QUESTION]);
  assert.equal(req.questions[MESSAGE_QUESTION].type, 'choice');
  assert.deepEqual(Object.keys(req.questions[MESSAGE_QUESTION].criteria).sort(), [...MESSAGE_TYPES].sort());
  assert.equal(MESSAGE_TYPES.length, 8);
});

// ---- /api/feedback: belief signal ----

test('feedback: accepts user_says_scam without helpful', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ request_id: 'test-123', verdict: 'not_scam', user_says_scam: true }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
});

test('feedback: rejects when neither helpful nor user_says_scam is boolean', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ request_id: 'test-123', helpful: null, user_says_scam: null }), res);
  assert.equal(res.statusCode, 400);
});

test('feedback: rejects non-boolean user_says_scam', async () => {
  setEnv();
  const res = makeRes();
  await feedbackHandler(makeReq({ request_id: 'test-123', user_says_scam: 'yes' }), res);
  assert.equal(res.statusCode, 400);
});

// ---- MODEL_ARM keyword switch ----

test('models: every decision keyword maps to its slug', () => {
  for (const [arm, slug] of Object.entries(MODEL_ARMS)) {
    const r = resolveModel({ MODEL_ARM: arm });
    assert.equal(r.model, slug);
    assert.equal(r.modelError, null);
  }
  assert.equal(Object.keys(MODEL_ARMS).length, 6);
});

test('models: keyword is case-insensitive and trimmed', () => {
  assert.equal(resolveModel({ MODEL_ARM: ' LUNA ' }).model, 'openai/gpt-6-luna-decisions');
});

test('models: MODEL_ARM wins over MODEL_SLUG', () => {
  const r = resolveModel({ MODEL_ARM: 'msdec', MODEL_SLUG: 'typesafe/jev-1.14' });
  assert.equal(r.model, 'microsoft/microsoft-decision-1.1');
});

test('models: unset arm falls back to MODEL_SLUG, then jev default', () => {
  assert.equal(resolveModel({ MODEL_SLUG: 'some/other-slug' }).model, 'some/other-slug');
  assert.equal(resolveModel({}).model, 'typesafe/jev-1.14');
});

test('models: unknown keyword is a loud config error, not a fallback', () => {
  const r = resolveModel({ MODEL_ARM: 'bogus', MODEL_SLUG: 'typesafe/jev-1.14' });
  assert.equal(r.model, '');
  assert.match(r.modelError, /Unknown MODEL_ARM "bogus"/);
});

test('models: chat arms are rejected with an adapter hint', () => {
  for (const arm of CHAT_ARMS) {
    const r = resolveModel({ MODEL_ARM: arm });
    assert.equal(r.model, '');
    assert.match(r.modelError, /chat arm/);
  }
});

test('check: invalid MODEL_ARM returns 500 config_error even in mock mode', async () => {
  setEnv({ modelArm: 'bogus' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error.code, 'config_error');
});

test('remedy: invalid MODEL_ARM returns 500 config_error', async () => {
  setEnv({ modelArm: 'qwen' });
  const res = makeRes();
  await remedyHandler(makeReq({ images: [TINY_PNG], verdict: 'scam' }), res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error.code, 'config_error');
});

test('check: MODEL_ARM=luna serves the luna slug in the response', async () => {
  setEnv({ modelArm: 'luna' });
  const res = makeRes();
  await checkHandler(makeReq({ images: [TINY_PNG], consent: validConsent }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.model, 'openai/gpt-6-luna-decisions-mock');
});

// ---- deprecated env aliases (pre-rename names still work) ----

test('env: legacy JEV_MODEL still resolves; MODEL_SLUG wins over it', () => {
  assert.equal(resolveModel({ JEV_MODEL: 'legacy/slug' }).model, 'legacy/slug');
  assert.equal(resolveModel({ MODEL_SLUG: 'new/slug', JEV_MODEL: 'legacy/slug' }).model, 'new/slug');
});

test('env: legacy MOCK_JEV still toggles mock; MOCK_MODE wins over it', () => {
  assert.equal(getConfig({ MOCK_JEV: '0' }).mockMode, false);
  assert.equal(getConfig({ MOCK_MODE: '1', MOCK_JEV: '0' }).mockMode, true);
  assert.equal(getConfig({}).mockMode, true);
});

test('env: legacy JEV_* tuning aliases still read', () => {
  const cfg = getConfig({ JEV_MAX_ATTEMPTS: '2', JEV_TIMEOUT_MS: '9000', JEV_PRICE_PER_M_INPUT: '0', JEV_BASE_URL: 'https://example.test/api' });
  assert.equal(cfg.maxAttempts, 2);
  assert.equal(cfg.timeoutMs, 9000);
  assert.equal(cfg.pricePerMInput, 0);
  assert.equal(cfg.baseUrl, 'https://example.test/api');
  const canonical = getConfig({ PROVIDER_MAX_ATTEMPTS: '4', JEV_MAX_ATTEMPTS: '2' });
  assert.equal(canonical.maxAttempts, 4);
});
