// Message-type classification for the on-demand "What is this then" panel on
// NOT SCAM results. PROVISIONAL 8-label taxonomy (no gate-repo source yet —
// recorded in PRD.md). Same mechanism as _remedy.js: a separate Decisions choice
// call; the frozen verdict contract in _criteria.js is never touched.
// Classifications only — all wording comes from the versioned MESSAGE_STEPS table.

import { decisionsUrl, assertDataUrl } from './_jev.js';
import { NEXT_STEPS } from './_templates.js';

export const MESSAGE_QUESTION = 'message_type';

export const MESSAGE_TYPES = Object.freeze([
  'personal',
  'bank_alert',
  'delivery',
  'promo',
  'service_notice',
  'work_school',
  'government',
  'other',
]);

export const MESSAGE_LABELS = Object.freeze({
  personal: 'Personal message',
  bank_alert: 'Bank / e-wallet alert',
  delivery: 'Delivery update',
  promo: 'Promo / marketing',
  service_notice: 'Service or bill notice',
  work_school: 'Work / school message',
  government: 'Government notice',
  other: 'Hard to place',
});

export const MESSAGE_CRITERIA = Object.freeze({
  personal:
    'Ordinary conversation with a person — family, friends, acquaintances — with no business or official purpose.',
  bank_alert:
    'A transaction alert, OTP, statement, or security notice from the reader’s own bank or e-wallet, with no ask to click, pay, or share codes.',
  delivery:
    'A parcel or courier update — shipping status, pickup or delivery schedule — from a delivery firm.',
  promo:
    'Marketing, advertising, or a promo/offer from a business, with no upfront-fee or credential ask.',
  service_notice:
    'A bill, utility, subscription, appointment, or account notice from a service the reader uses.',
  work_school:
    'Work or school communication — colleagues, employers, teachers, classmates — about tasks, schedules, or announcements.',
  government:
    'An official notice or service message from a government agency.',
  other:
    'None of the above fits, or the content is too unclear to place.',
});

export const MESSAGE_INSTRUCTIONS =
  'Classify what this message thread IS, not whether it is a scam (it was already judged not a scam). ' +
  'Pick the single best-fitting category by the sender and the purpose of the thread. ' +
  'If it is a mix, choose the dominant purpose. Use other when nothing fits or the content is too unclear.';

// Versioned copy: what the message likely is + how to stay safe around it.
export const MESSAGE_STEPS = Object.freeze({
  personal: [
    'Looks like an ordinary conversation with someone you know.',
    'If the sender or number is unexpected, verify through a channel you already trust before sharing anything personal.',
    'Watch for follow-up messages asking for money, codes, or links — re-check those before acting.',
  ],
  bank_alert: [
    'Looks like a routine alert from your own bank or e-wallet.',
    'Confirm it in the official app — real alerts match activity you can see there.',
    'Banks never ask you to reply with OTPs or passwords; if a follow-up does, treat it as a scam.',
  ],
  delivery: [
    'Looks like a parcel or courier update.',
    'Track the parcel only in the courier’s official app or site, using a tracking number you already have.',
    'Ignore any “fee” or link in the message — pay nothing through it.',
  ],
  promo: [
    'Looks like marketing or a promo from a business.',
    'No action needed unless you want the offer; check it on the company’s official site or app.',
    'Never pay an upfront fee or share codes to “claim” a promo.',
  ],
  service_notice: [
    'Looks like a bill, subscription, or account notice from a service you use.',
    'Check the bill or account in the provider’s official app — not through links in the message.',
    'Pay only through the official app or a channel you already trust.',
  ],
  work_school: [
    'Looks like work or school communication.',
    'If it asks for anything unusual (payments, files, credentials), confirm with the person through a channel you already know.',
    'Unexpected attachments or links deserve a second look before opening.',
  ],
  government: [
    'Looks like an official government notice.',
    'Verify it on the agency’s official website or hotline — not via links or numbers in the message.',
    'Government agencies do not ask for OTPs, passwords, or “clearance fees” by text.',
  ],
  other: NEXT_STEPS.not_scam,
});

export function buildClassifyRequest(model, imageDataUrls) {
  const state = imageDataUrls.map((url) => {
    assertDataUrl(url);
    return { type: 'image_url', image_url: { url } };
  });
  const criteria = {};
  for (const t of MESSAGE_TYPES) criteria[t] = MESSAGE_CRITERIA[t];
  return {
    model,
    state,
    questions: {
      [MESSAGE_QUESTION]: { type: 'choice', instructions: MESSAGE_INSTRUCTIONS, criteria },
    },
  };
}

export async function decideClassifyOnce(cfg, imageDataUrls, { fetchImpl = fetch, signal } = {}) {
  const body = buildClassifyRequest(cfg.model, imageDataUrls);
  const t0 = Date.now();
  let resp;
  try {
    resp = await fetchImpl(decisionsUrl(cfg.baseUrl), {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    return { status: 0, payload: null, requestId: null, latencyMs: Date.now() - t0, usage: {}, transportError: String(e?.message || e) };
  }
  const latencyMs = Date.now() - t0;
  let payload = null;
  try {
    payload = await resp.json();
  } catch {
    payload = null;
  }
  const requestId = resp.headers?.get?.('x-request-id') || resp.headers?.get?.('request-id') || payload?.id || null;
  return { status: resp.status, payload, requestId, latencyMs, usage: payload?.usage || {} };
}

export function mockClassifyPayload(kind = 'personal') {
  const answers = { [MESSAGE_QUESTION]: {} };
  if (kind === 'refusal') {
    answers[MESSAGE_QUESTION] = { type: 'refusal' };
  } else if (kind === 'lowconf') {
    const probabilities = {};
    for (const t of MESSAGE_TYPES) probabilities[t] = t === 'personal' ? 0.45 : 0.55 / 7;
    answers[MESSAGE_QUESTION] = { type: 'choice', choice: 'personal', probabilities, confidence: 0.2 };
  } else {
    const chosen = MESSAGE_TYPES.includes(kind) ? kind : 'personal';
    const probabilities = {};
    for (const t of MESSAGE_TYPES) probabilities[t] = t === chosen ? 0.82 : 0.18 / 7;
    answers[MESSAGE_QUESTION] = { type: 'choice', choice: chosen, probabilities, confidence: 0.7 };
  }
  return {
    id: `mock-msg-${Math.random().toString(16).slice(2, 10)}`,
    model: 'typesafe/jev-1.14-mock',
    answers,
    usage: { input_tokens: 0, output_tokens: 0, cost: 0, is_byok: false },
  };
}

export async function decideClassifyMock(cfg, imageDataUrls) {
  const payload = mockClassifyPayload(cfg.mockMessageType);
  payload.model = `${cfg.model}-mock`;
  const n = imageDataUrls.length;
  const tokens = 440 + 1101 * n;
  payload.usage.input_tokens = tokens;
  payload.usage.cost = Math.round((tokens / 1e6) * cfg.pricePerMInput * 1e8) / 1e8;
  // Small delay so the client's loading state is observable in mock mode too.
  await new Promise((r) => setTimeout(r, 900));
  return { status: 200, payload, requestId: payload.id, latencyMs: 900, usage: payload.usage };
}

export function topMessage(probabilities) {
  if (!probabilities) return null;
  let top = MESSAGE_TYPES[0];
  for (const t of MESSAGE_TYPES) if (probabilities[t] > probabilities[top]) top = t;
  return { label: top, value: probabilities[top] };
}