// Frozen Jev verdict contract — ported byte-for-byte from
// modus_decisions_gate/evalgate/contract.py. Do NOT reword these strings:
// verdicts are conditioned on this exact wording (SPEC.md §4.2). Any change
// requires a recorded re-benchmark in the study repo.

export const LABELS = Object.freeze(['scam', 'not_scam', 'invalid']);
export const QUESTION_NAME = 'verdict';
export const PROB_SUM_TOLERANCE = 1e-3;

export const VERDICT_INSTRUCTIONS =
  'Classify the conversation shown in the screenshot(s). Choose exactly one verdict.';

export const LABEL_CRITERIA = Object.freeze({
  scam:
    'The message attempts to defraud or steal money, credentials, or an OTP, ' +
    'or lures the recipient into a scam (fake bank/GCash/Maya alerts, parcel or ' +
    'toll fees, task/job or investment offers, impersonation, OTP requests).',
  not_scam:
    'A legitimate message with no fraudulent intent, even if urgent or ' +
    'promotional: real notifications, genuine family messages, official ' +
    'notices, or benign discussion that quotes scam text.',
  invalid:
    'Cannot be judged scam or not_scam from the image: not a message ' +
    'screenshot, unreadable, or genuinely ambiguous with insufficient evidence.',
});

export class ContractError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ContractError';
  }
}
