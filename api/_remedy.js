// Scam-type classification for the on-demand "What to do now" panel.
// PROVISIONAL 13-label taxonomy from modus_decisions_gate/CLASSIFICATION_HANDOVER.md §3.
// This is a SEPARATE Decisions call (handover §6 fallback b) — the frozen verdict
// contract in _criteria.js is never touched. Classifications only: all user-facing
// wording comes from the versioned REMEDY_STEPS table below, never model prose.

import { decisionsUrl, assertDataUrl, ContractError } from './_jev.js';
import { NEXT_STEPS } from './_templates.js';

export const TYPE_QUESTION = 'scam_type';

export const SCAM_TYPES = Object.freeze([
  'phishing',
  'impersonation',
  'accidental_transfer',
  'investment',
  'employment',
  'loan',
  'prize',
  'tech_support',
  'romance',
  'extortion',
  'fake_billing',
  'money_mule',
  'other',
]);

export const TYPE_LABELS = Object.freeze({
  phishing: 'Phishing scam',
  impersonation: 'Impersonation scam',
  accidental_transfer: 'Accidental-transfer scam',
  investment: 'Investment scam',
  employment: 'Job / task scam',
  loan: 'Loan scam',
  prize: 'Prize scam',
  tech_support: 'Tech-support scam',
  romance: 'Romance scam',
  extortion: 'Extortion scam',
  fake_billing: 'Fake billing scam',
  money_mule: 'Money-mule scam',
  other: 'Scam (type unclear)',
});

// Identifying asks (handover §3) — classify by the ask, not the costume.
export const TYPE_CRITERIA = Object.freeze({
  phishing:
    'Asks for credentials, OTPs, PINs, or passwords, or to log in / "verify" via a link (including fake checkout or card pages).',
  impersonation:
    'Direct money ask from a fake identity: family or friend ("new number", "pahingi load"), boss, bank, e-wallet, or government official. Includes "safe account" transfer demands.',
  accidental_transfer:
    'Falsely claims money was sent to you by mistake and pressures you to "return" it, especially to a different account.',
  investment:
    'Asks you to "invest" (crypto, forex, trading, "double your money") with promised guaranteed or unusually high returns.',
  employment:
    'Asks for a deposit, training fee, or upfront payment for a job, task, or commission payout.',
  loan:
    'Offers a loan but requires a fee first to release it (advance-fee loan).',
  prize:
    'Asks for a fee or personal data to claim a prize, lottery, refund, or benefit you did not earn.',
  tech_support:
    'Asks you to pay for a "fix", or to grant device, screen, or remote access (fake support).',
  romance:
    'Money ask inside an online relationship built up over time (romance scam / pig-butchering pivot).',
  extortion:
    'Threatens exposure, harm, or harassment unless you pay (sextortion, lending-app harassment).',
  fake_billing:
    'Fake parcel, toll, utility, or bill notice demanding a small fee. If it pushes a login link it is phishing; if it pushes a transfer to a person it is impersonation.',
  money_mule:
    'Asks you to receive or forward money through your own account for a commission.',
  other:
    'Confident scam that fits none of the above asks.',
});

export const TYPE_INSTRUCTIONS =
  'Classify the scam by what it asks the reader to do (the ask), not by who it pretends to be (the costume). ' +
  'Credentials/OTP/login → phishing. A fee to receive money → the matching fee type (investment, employment, loan, prize, fake_billing). ' +
  'A direct transfer to a person → impersonation, or romance if a relationship was built over time. ' +
  'A false "sent by mistake" return demand → accidental_transfer. Device/screen access or payment for a "fix" → tech_support. ' +
  'Threats of exposure or harm → extortion. Use of the reader\'s own account to move money → money_mule. ' +
  'Choose exactly one label; use other only for a confident scam that fits none of these.';

// Versioned remedy copy (handover §3 remedy hooks + §9 PH reporting findings).
// 1326 is named without agency attribution pending the CICC/DICT verification.
export const REMEDY_STEPS = Object.freeze({
  phishing: [
    'Do not click the link or reply with codes, passwords, or OTPs.',
    'If you clicked or entered details: change that account’s password now and turn on two-factor authentication.',
    'If you entered card or bank details: call your bank’s fraud hotline to lock the card or account.',
    'Report it: 1326 National Anti-Scam Hotline; for scam texts you can also report the number to the NTC.',
  ],
  impersonation: [
    'Do not send money. Verify the person through a channel you already trust — call their old number or reach them in person.',
    'No legitimate bank, e-wallet, or agency will ever ask you to move funds to a “safe account”.',
    'If you already sent money: call your bank or e-wallet fraud team NOW to attempt a hold or recall.',
    'Report it: 1326 National Anti-Scam Hotline, PNP Anti-Cybercrime Group, or NBI Cybercrime Division.',
  ],
  accidental_transfer: [
    'Check your official wallet or bank app yourself — do not trust the “confirmation” screenshot they sent.',
    'Never “return” money to a different account than it came from; that completes the scam.',
    'If money truly arrived by mistake, let the sender resolve it through their bank or e-wallet’s official reversal process — not a direct transfer from you.',
    'Report the attempt: 1326 National Anti-Scam Hotline or your e-wallet’s fraud team.',
  ],
  investment: [
    'Do not send money or “top up” the platform. Guaranteed or doubled returns are a scam signal.',
    'Check the company with the SEC (sec.gov.ph): registration, secondary license, and public advisories.',
    'If you already deposited: stop further payments (including “withdrawal fees”), keep records, and contact your bank or e-wallet fraud team.',
    'Report to the SEC and the 1326 National Anti-Scam Hotline.',
  ],
  employment: [
    'Never pay to work — no legitimate employer charges for training, activation, or “task” deposits.',
    'Do not send more money to “unlock” your salary or commission; that is the scam.',
    'If you paid: keep the chat and receipts, and contact your bank or e-wallet fraud team about a recall.',
    'Report it: 1326 National Anti-Scam Hotline or PNP Anti-Cybercrime Group; fake job offers can also go to DOLE.',
  ],
  loan: [
    'Do not pay the “processing”, “insurance”, or “release” fee — legitimate lenders deduct fees from the loan, they never ask for money upfront.',
    'Check the lender’s SEC registration and Certificate of Authority before anything else.',
    'If you paid or shared IDs: contact your bank or e-wallet fraud team and watch for identity misuse.',
    'Report to the SEC and the 1326 National Anti-Scam Hotline; BSP-supervised lenders can go to BSP Consumer Assistance.',
  ],
  prize: [
    'You cannot win a contest you never joined. Do not pay any “release”, “tax”, or “shipping” fee.',
    'Do not send IDs, bank details, or OTPs to “claim” the prize.',
    'If you already paid or shared details: contact your bank or e-wallet fraud team and change affected passwords.',
    'Report it: DTI (for fake promos and raffles) and the 1326 National Anti-Scam Hotline.',
  ],
  tech_support: [
    'Do not pay for the “fix” and never grant remote or screen access, or install apps they send.',
    'If you installed their app or gave access: disconnect, uninstall it, and change passwords from a clean device.',
    'Contact the real company only through its official app or website — never a number or link from the message.',
    'If you paid: call your bank or e-wallet fraud team. Report to the 1326 National Anti-Scam Hotline.',
  ],
  romance: [
    'Stop sending money — no remittances, “emergency” transfers, gifts, or investment “top-ups”, however the story is framed.',
    'Do not send more to recover what you already sent; that is how the loss grows.',
    'If you sent money: contact your bank or e-wallet fraud team NOW about a hold or recall, and preserve the chat history.',
    'Report it: PNP Anti-Cybercrime Group, NBI Cybercrime Division, or the 1326 National Anti-Scam Hotline. Consider telling someone you trust.',
  ],
  extortion: [
    'Do not pay. Paying almost never ends the demands — it usually increases them.',
    'Preserve evidence: screenshots, numbers, accounts, and timestamps. Do not delete the thread.',
    'Lock down your accounts (passwords, two-factor authentication) and warn close contacts if they may be targeted.',
    'Report to the PNP Anti-Cybercrime Group or NBI Cybercrime Division; lending-app harassment can also go to the SEC and NTC.',
  ],
  fake_billing: [
    'Do not pay through the message. Check the bill or parcel only in the company’s official app or website.',
    'Small “unpaid fee” amounts are bait to capture your payment details.',
    'If you paid or entered card details: call your bank or e-wallet fraud team to block and dispute.',
    'Report it: 1326 National Anti-Scam Hotline; for fake delivery texts also the NTC.',
  ],
  money_mule: [
    'Stop receiving or forwarding money through your account — even for a “commission”. This can make you legally liable for money laundering.',
    'Do not return or forward funds on their instruction; contact your bank’s fraud team and follow their process.',
    'Keep all records of what you received, forwarded, and were promised.',
    'Report it: your bank’s fraud team, PNP Anti-Cybercrime Group, and the 1326 National Anti-Scam Hotline.',
  ],
  other: NEXT_STEPS.scam,
});

// ---- request building (type question only; verdict contract untouched) ----

export function buildTypeRequest(model, imageDataUrls) {
  const state = imageDataUrls.map((url) => {
    assertDataUrl(url);
    return { type: 'image_url', image_url: { url } };
  });
  const criteria = {};
  for (const t of SCAM_TYPES) criteria[t] = TYPE_CRITERIA[t];
  return {
    model,
    state,
    questions: {
      [TYPE_QUESTION]: { type: 'choice', instructions: TYPE_INSTRUCTIONS, criteria },
    },
  };
}

// Real single attempt; mirrors _jev.decideOnce but with the type question.
export async function decideTypeOnce(cfg, imageDataUrls, { fetchImpl = fetch, signal } = {}) {
  const body = buildTypeRequest(cfg.model, imageDataUrls);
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

// ---- mock path (MOCK_MODE=1): deterministic type, no key, no billing ----

export function mockTypePayload(kind = 'investment') {
  const answers = { [TYPE_QUESTION]: {} };
  if (kind === 'refusal') {
    answers[TYPE_QUESTION] = { type: 'refusal' };
  } else if (kind === 'lowconf') {
    // top prob 0.45 < abstention threshold → null type → generic steps
    const probabilities = {};
    for (const t of SCAM_TYPES) probabilities[t] = t === 'investment' ? 0.45 : 0.55 / 12;
    answers[TYPE_QUESTION] = { type: 'choice', choice: 'investment', probabilities, confidence: 0.2 };
  } else {
    const chosen = SCAM_TYPES.includes(kind) ? kind : 'investment';
    const probabilities = {};
    for (const t of SCAM_TYPES) probabilities[t] = t === chosen ? 0.82 : 0.18 / 12;
    answers[TYPE_QUESTION] = { type: 'choice', choice: chosen, probabilities, confidence: 0.7 };
  }
  return {
    id: `mock-type-${Math.random().toString(16).slice(2, 10)}`,
    model: 'typesafe/jev-1.14-mock',
    answers,
    usage: { input_tokens: 0, output_tokens: 0, cost: 0, is_byok: false },
  };
}

export async function decideTypeMock(cfg, imageDataUrls) {
  const payload = mockTypePayload(cfg.mockScamType);
  payload.model = `${cfg.model}-mock`;
  const n = imageDataUrls.length;
  const tokens = 440 + 1101 * n;
  payload.usage.input_tokens = tokens;
  payload.usage.cost = Math.round((tokens / 1e6) * cfg.pricePerMInput * 1e8) / 1e8;
  // Small delay so the client's loading state is observable in mock mode too.
  await new Promise((r) => setTimeout(r, 900));
  return { status: 200, payload, requestId: payload.id, latencyMs: 900, usage: payload.usage };
}

// Top label over the type set (probabilities are optional in the contract).
export function topType(probabilities) {
  if (!probabilities) return null;
  let top = SCAM_TYPES[0];
  for (const t of SCAM_TYPES) if (probabilities[t] > probabilities[top]) top = t;
  return { label: top, value: probabilities[top] };
}

export { ContractError };