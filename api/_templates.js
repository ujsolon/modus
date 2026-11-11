// Static, model-free result copy (SPEC.md §7.3). Kept server-side so wording
// is consistent and versioned with the release, and so the client stays dumb.

export const NEXT_STEPS = Object.freeze({
  scam: [
    'Do not reply, send money, or share OTPs / codes / passwords.',
    'Block the sender and do not click any links in the message.',
    'If you already shared info or paid: call your bank or e-wallet hotline NOW and change your passwords.',
    'Report it: 1326 National Anti-Scam Hotline, PNP Anti-Cybercrime Group, or NBI Cybercrime.',
  ],
  not_scam: [
    'No obvious threat indicators found — this is not a guarantee it is safe.',
    'If it asks for money or personal data, verify through a channel you already trust (official app/site, a number you know).',
    'Watch for unexpected follow-up messages; re-check before acting on them.',
  ],
  invalid: [
    'Add more screenshots so we can see the full conversation.',
    'Include the sender header (name or number) at the top.',
    'Include earlier messages that led up to this one.',
    'Re-take any blurry or cropped screenshots.',
  ],
});

export const DISCLAIMER = 'modus uses AI and may make mistakes. Verify before acting.';

// Static, non-generative explanation shown when Tier-2 is disabled. This is
// general scam education — NOT an analysis of the user's specific image. Jev
// (Tier-1) returns no scam_type, so this is keyed by verdict only; per-type
// explanations arrive with Tier-2 (see backlog #7).
export const STATIC_SCAM_EXPLANATION = Object.freeze({
  red_flags: [
    'Asks for OTPs, passwords, or PINs — real banks and e-wallets never ask for these.',
    'Creates urgency or threats ("account will be closed", "pay now") to rush you into acting.',
    'Contains links to unfamiliar sites, or asks you to click to "verify" your account.',
    'Impersonates a bank, GCash/Maya, a delivery firm, or a government agency.',
    'Promises easy money, prizes, or job tasks that require an upfront deposit.',
  ],
  scam_type: null,
  language: null,
  platform: null,
  note: 'Common signs of scam messages — general guidance, not a detail-by-detail analysis of your screenshot.',
});

export const NOT_SCAM_LIMITATION = 'No obvious threat indicators found. Not a guarantee of safety.';

// Reporting channels surfaced by the [Report to authorities] CTA.
export const REPORT_CHANNELS = Object.freeze([
  { name: '1326 National Anti-Scam Hotline', detail: 'DICT nationwide hotline' },
  { name: 'PNP Anti-Cybercrime Group', detail: 'pcg.pnp.gov.ph' },
  { name: 'NBI Cybercrime Division', detail: 'nbi.gov.ph' },
]);
