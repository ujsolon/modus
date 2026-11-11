# PRD: modus — PH scam detection & education PWA

**Status:** Draft v0.3 — synced with JEV_INTEGRATION_HANDOFF.md (verified API contract); PWA-first; Tier-2 deferred to on-demand
**Date:** 2026-11-10
**Owner:** DELL

---

## 1. Problem & Context

- Large PH info leaks (early Nov 2026 and preceding weeks) make sender verification of messages critical — scammers now possess real personal data, so "they know my name" is no longer a trust signal.
- Filipinos already share scam conversations on Facebook as informal warnings; there is no dedicated, structured submission channel.
- Platform spam filters (Google Messages Scam Detection) are English-first, on-device, and do not cover Messenger, Viber, or Taglish/regional-language social engineering.
- **Positioning: "the screen after the spam filter"** — the human-facing second opinion for conversations that reach the user anyway.

## 2. Goals

1. Improve scam detection for PH users via instant screenshot analysis.
2. Public education via a gamified scam-spotting experience.
3. Build a consented, PII-redacted corpus of PH scam conversations that feeds model improvement (long-term flywheel: check → game labels → training data).

## 3. Non-Goals (v1)

- No user accounts / sign-in for core features.
- No native Android app in v1 — **PWA/web-first**; native revisited only if validation shows share-sheet/redaction needs demand it.
- No Tier-2 explanation call in the initial check — classification only; explanations gated behind an expand button (§6 F1).
- No public tagging of specific numbers or persons (deferred; defamation + SIM Registration Act exposure).
- No RPG-style narrative game (deferred; marketing phase 2).
- No real-time inbox integration / SMS interception (platform-restricted, privacy-heavy).
- No claim of certainty: verdicts are probabilistic second opinions, always with limitations shown.

## 4. Target Users

- **Primary:** PH mobile users (mobile-browser-first, PWA) who receive suspicious SMS/Messenger/Viber messages and currently ask friends or FB groups "scam ba ito?"
- **Secondary:** Family members checking on behalf of less tech-savvy relatives (OFW families, elderly).
- **Tertiary (game):** Students / casual users who enjoy quiz content; the game is also the annotation workforce.

## 5. Competitive Landscape & Lessons

| Competitor | What they do | Lesson for us |
|---|---|---|
| [isthisspam.org](https://isthisspam.org/) (web; [Android app](https://play.google.com/store/apps/details?id=org.isthisspam.app) 100+ downloads, features locked) | Paste text/link/number or upload screenshot/PDF. **OCR only, no vision model.** Free, no signup. Verdict + "Why we said this" + "What to do now" + SuperScan upsell. | Adopt: explanation + next-steps structure; "Limited evidence" honesty. Avoid: OCR-only misses visual cues (fake UI, profile pics, sender headers); locking features behind an app kills adoption. Their quiz items lack scenario context — ours must include it. |
| [Aura Spot the Scam](https://www.aura.com/resources/spot-the-scam) | Quiz only, no identifier. Clean UI, red-flag bullets (🚩 random number, 🚩 non-official URL, 🚩 payment ask), **social proof: "85% of users spotted this correctly"**, hotline CTA. | Adopt: red-flag bullet format + social-proof stat in our game (engagement + education). They upsell a phone hotline; we upsell nothing in v1. |
| Trend Micro ScamCheck (Google Play, 500k+ downloads, no webapp) | Chat-like UI; attach screenshot/video/link/phone number. Replies: verdict → scam intent explanation → Report/Share buttons → "Was this helpful?" → AI-mistakes disclaimer. | Adopt: Report + Share buttons, helpfulness feedback (free label signal), prominent disclaimer. 500k downloads proves demand exists; their weakness is PH-language/local-context depth. |
| Scamless, AI Scam Checker (iOS), Bitdefender Scamio, Scamwise, Google Messages | English-first detectors; subscription or ecosystem-locked. | Gap: Taglish/regional languages, messenger-context screenshots, zero-friction free tier. |

**Key market insight:** free tools are sparse, but this is likely monetization strategy (upsell to security suites), not raw inference cost — see §8. A genuinely free, fast, PH-language-first checker is a viable wedge.

## 6. MVP Features

### F1 — Screenshot Scam Check (core)

**Flow (web-first PWA):** user opens web app → adds 1–5 screenshots (file picker, paste, camera; Web Share Target on Android Chrome — **confirmed unsupported on iOS Safari** ([WebKit #194593](https://bugs.webkit.org/show_bug.cgi?id=194593)), iOS users use the upload flow: save image → open PWA → add; share_target is a progressive enhancement, upload is the universal path) → PII redaction (placement **decision required** — ML Kit is native-only and unavailable in a PWA; v1 recommendation is server-side redaction in our backend *before* the Jev call, so raw images never reach OpenRouter — see §9, §12) → image preprocessing (§7 API constraints) → verdict in <5s → result screen. No signup, no account.

**Multi-screenshot input:**
- Accept **1–5 screenshots** per check (MVP limit). One screenshot often cuts off a mobile thread; multi-input is a first-class path, not an edge case.
- **Order = chronological, user-controlled.** Default to selection order; drag-to-reorder with numbered badges (1…n). No auto-sorting — timestamps are frequently cropped out.
- Guidance at upload: "Include the sender header (name/number) and as much of the thread as you can."
- Limit rationale: Jev input cost scales linearly (**measured: 5 images ≈ $0.00025 total** — trivial), latency budget, mobile UI simplicity. Revisit limit based on Invalid-rate data.
- `Invalid` / low-confidence verdicts CTA **"Add more screenshots"** rather than dead-ending.

**Result screen contains:**
1. **Verdict:** `Scam` / `Not Scam` / `Invalid` (insufficient evidence — blurry, cropped, no message content).
2. **Confidence = Jev's top probability**, shown honestly ("Limited evidence" state below the **0.5 abstention threshold**, per isthisspam's pattern). Never display the API's `confidence` field — it is a distribution-concentration metric, not a scam probability.
3. **What to do now:** static per-verdict templates (v1.0), including *verify via another channel* (call the official number, check with the original sender) — the follow-up action isthisspam's quiz lacks.
4. **"Why is this a scam?" expand button → on-demand Tier-2 LLM call** (not part of the initial check) producing 2–4 red-flag bullets (🚩 Aura-style) + `scam_type`. **DECIDED (v1.0): button is free, no registration gate** — registration conflicts with the ease-of-use bar; revisit only at P4 accounts. Most checks won't expand → cost/latency stay minimal.
5. **Context follow-up when Invalid/low-confidence:** ask for sender number, platform, or additional screenshots (multi-input flow above) rather than guessing.
6. **CTAs:** Report to 1326 National Anti-Scam Hotline / PNP ACG; Share result; "Was this helpful?" feedback.
7. **Disclaimer:** AI may make mistakes; verify before acting.

**Metadata schema (draft) — by layer:**

```json
// Tier-1 — Jev, every check (verified contract, JEV_INTEGRATION_HANDOFF.md §4)
{
  "verdict": "scam | not_scam | invalid",      // 'refusal' also maps to invalid
  "probabilities": { "scam": 0.82, "not_scam": 0.12, "invalid": 0.06 },  // OPTIONAL in response — handle absence; top probability drives UI + abstention
  "measured_cost_usd": 0.000065                 // from usage.cost — log per request, never recompute
}

// Tier-2 — small generative LLM, ONLY on "Why?" expand (model TBD from PH-language benchmark)
{
  "scam_type": "phishing | social_engineering | romance | investment | job_offer | impersonation | loan | gambling | other",
  "language": "en | fil | taglish | ceb | ilo | other",
  "platform": "sms | viber | messenger | whatsapp | telegram | email | unknown",
  "red_flags": ["..."],
  "next_steps_detail": ["..."]
}

// Static — no model, v1.0
{ "next_steps": ["per-verdict templates"], "evidence_limitations": "..." }
```

Jev is non-generative: it returns **only** the typed choice (+ probabilities). Every field above Tier-1 must come from Tier-2 or static templates — never infer `scam_type` from Tier-1 output.

### F2 — Scam or Not Scam (game)

- Given a (redacted) screenshot **with scenario context** (who claims to be who, what preceded it), user chooses: **Scam 🚫 (block icon)** or **Not Scam 💬 (reply icon)**.
- After answer: correct verdict + red-flag bullets + **"X% of users spotted this correctly"** (Aura-style social proof) + one-line lesson.
- Corpus seeded from: manually cleaned FB-shared scam convos (user-submitted to us, not scraped), anonymized F1 submissions (with consent), and curated synthetic examples.
- **Post-answer explanations are human-authored in the curated corpus** (red flags + scenario_context per item) — the game has no Tier-2 dependency and works fully offline-model-wise.
- **Every answer is an annotation** → labeling pipeline for F4 (model training). Track per-item agreement; low-agreement items get review, not blind training use.
- **PII obfuscation is a hard priority** — no real names/numbers/faces visible in game items, ever.
- No account needed; optional local streak/score.

### UI Layout (both features — keep it simple)

Single column, no chrome, one action row:

```
F1 Check                    F2 Game
┌──────────────────┐        ┌──────────────────┐
│                  │        │                  │
│   photo(s)       │        │   photo          │
│   (top, swipe/   │        │   + scenario     │
│    stack, 1…n)   │        │   context line   │
│                  │        │                  │
├──────────────────┤        ├──────────────────┤
│ [+ Add] [Submit] │        │ [🚫 Scam] [💬 Not]│
└──────────────────┘        └──────────────────┘
  same horizontal row         same horizontal row
```

- F1: photos on top; **Add** and **Submit** on one bottom row. Result replaces the screen after submit. Result screen: verdict + confidence state → static next steps → collapsible **"Why is this a scam?"** row (Tier-2 on-demand) → Report/Share CTAs → disclaimer.
- F2: photo on top (with scenario context — fixes isthisspam's contextless-quiz weakness); **Scam (block icon)** and **Not Scam (reply icon)** on one bottom row. Feedback (verdict, red flags, social-proof stat) appears after the choice.
- No tabs-within-tabs, no modals for the core path. Everything else (report, share, settings) is secondary.

### Flywheel

F1 submissions (consented) → redacted corpus → F2 game items → human labels → training/eval data → better F1 verdicts → more users. User's separate PH-language LLM benchmarking repo plugs in here for model selection and scam-understanding evals.

## 7. Architecture (draft)

```
[PWA client — browser]
  file picker / paste / camera / Web Share Target (1–5 images, user-ordered)
  → PII redaction (placement DECISION REQUIRED — ML Kit is native-only;
    v1 recommendation: server-side in our backend, before the Jev call)
  → image preprocessing (verified API constraints):
      webp/HEIC → PNG/JPEG only · EXIF rotate-then-strip (API does NOT apply EXIF)
      clamp sides to 256–1,568 px · total pixels 78,400–2,458,624
      ≤16 MiB/image · ≤32 MiB body · base64 data-URL encode
  → POST to backend — client NEVER calls OpenRouter directly (key is server-side only)
[Backend — stateless]
  → build ordered `state` array: images only, chronological
      (D5: no scenario_context text in Tier-1 — the model judges what the user sees)
  → POST https://openrouter.ai/api/alpha/decisions
      (do NOT use /api/v1/systemone — different envelope, 404s)
      model PINNED: typesafe/jev-1.14 (dated snapshot per release; never ship jev-latest)
      questions.verdict: choice {scam, not_scam, invalid} + per-label criteria
  → strict parse (never silently repair): only type+choice required;
      probabilities/confidence optional → handle both branches;
      refusal OR invalid-choice → invalid (two paths, same handling);
      malformed → error + retry, never invent a verdict
  → abstention: top probability < 0.5 → invalid → "Add more screenshots" CTA
  → retries: 429/500/502/503/504/529 transient → bounded backoff;
      400/413 → fix image, don't retry; 401/403/404 → config bug, don't retry;
      timeout = billing_ambiguous (no idempotency key documented → retries may
      double-bill); per-session runaway cost cap
[Tier-2 — on-demand only, "Why?" expand]
  small generative LLM (model TBD from PH-language benchmark)
  → red_flags[], next_steps_detail[], scam_type, language, platform
[Storage]
  consented submissions → redacted corpus store → game item pipeline → training/eval sets
```

**OCR decision: resolved.** No OCR needed for classification — Jev accepts images natively and multi-image is verified live. Tesseract remains rejected (weak on Taglish chat screenshots). ML Kit is the reference tool for on-device redaction but is **native-only — unavailable in the PWA**, which makes redaction placement an open decision (§9, §12). Server-side OCR (Textract/Google Vision) stays a fallback only if redaction quality demands it.

**Jev vs LLM-based classification: validated at contract level, not yet at accuracy level.** The live smoke test (Stage 0) verified endpoint, schema, image handling, probabilities, cost, and latency; Stage 1 proved the pipeline on a synthetic scaffold. **Tagalog/Taglish accuracy and real-corpus precision remain unverified** (handoff §8) — this is still the go/no-go gate for launch. The hybrid stands with one change: Tier-2 is now on-demand via the "Why?" button, not automatic.

### 7.1 Eval-First Model Study (P0 — separate repo)

**Decision: finish the study before building the product.** The riskiest assumption is decision-model performance on common PH scams; the study gates the prototype. Lives in a **separate sibling repo** (research lifecycle, sensitive corpus with its own consent/redaction pipeline, plugs into the existing PH-language LLM benchmarking initiative). This repo stays product-only.

**Status (2026-11-10, per `JEV_INTEGRATION_HANDOFF.md`):** Stage 0 (live contract + cost/latency smoke) passed; Stage 1 (synthetic scaffold) passed — pipeline proven, classifier accuracy not. Stage 2 on a real PH corpus (this section's design) is pending and remains the launch gate.

**Corpus design:** curated matrix of common PH scams —

| scam_type | Representative platforms | Example patterns |
|---|---|---|
| smishing | SMS, Viber | fake parcel delivery, bank/GCash/Maya alerts, LTO/SSS/PNP notices, toll fees |
| job/task scam | Messenger, Telegram, SMS | "like & subscribe" tasks, WFH encoding offers |
| investment | Messenger, Telegram, FB groups | double-your-money, crypto/forex signal groups |
| romance | dating apps → Messenger | relationship → investment pivot (pig butchering) |
| impersonation | SMS, Messenger | friend/relative "pahingi load"/emergency, boss fraud, government agencies |
| loan scam | SMS, app ads | illegal online lending, fake approvals, harassment |
| marketplace | FB Marketplace/Messenger | fake payment proofs, overpayment refund |
| OTP/account takeover | SMS, call + Messenger | fake "GCash support" asking for OTP |
| gambling | FB, Telegram | e-sabong/casino "guaranteed wins" |
| charity | FB, Messenger | fake disaster relief drives |

**Matrix dimensions per item:** scam_type × platform × language (en/fil/taglish/ceb/…) × screenshot_count (1, 2–3, 4–5) × ground_truth.

**Hard negatives required:** legitimate messages that *look* scammy (real GCash/bank notifications, real delivery updates, urgent-but-legit family messages). Without them the study measures recall only, not false-accusation rate — and false accusations are the costlier error (§10).

**Item schema (game-compatible from day one, so the corpus later seeds F2):**

```json
{
  "id": "...",
  "ground_truth": "scam | not_scam",
  "scam_type": "...",
  "platform": "...",
  "language": "...",
  "screenshots": ["ordered paths, chronological"],
  "screenshot_count": 1,
  "scenario_context": "who claims to be who, what preceded — required for game use",
  "source": "user_submitted | curated_synthetic | public_post_with_permission",
  "consent_status": "...",
  "redaction_status": "pending | done",
  "difficulty_notes": "..."
}
```

**Study protocol:** ~100–150 items initial, balanced scam/not-scam with hard negatives. Compare: (a) Jev decisions endpoint on images, (b) small VLM (Gemini Flash-class) OCR+classify in one call, (c) OCR (Tesseract/ML Kit) → text LLM. Metrics: per-class precision/recall, calibration (does Jev's confidence track accuracy?), Taglish vs English delta, multi-screenshot vs single delta, latency, cost/check. Output: model choice for §7 Tier 1 + go/no-go on the hybrid architecture.

**→ Integration handoff:** [`JEV_INTEGRATION_HANDOFF.md`](JEV_INTEGRATION_HANDOFF.md) — verified API request/response shape, image constraints, cost/latency, error/retry behavior, and web/Android wiring for Tier-1 (Jev). Stage 0 contract + live smoke passed; Filipino/Taglish accuracy on the real corpus is still pending (§8 of that doc).

## 8. Cost Model (rough, verify before committing)

| Component | Cost/check | Notes |
|---|---|---|
| Jev verdict (Tier-1) | **measured:** `input_tokens ≈ 440 + 1101×n_images` × $0.042/M, output free | 1 img $6.5e-5 · 2 img $1.11e-4 · **5 img $2.5e-4** |
| Explanation LLM (Tier-2) | ~$0.0005–0.002, **only on "Why?" expand** | most checks never expand |
| Infra (stateless API + storage) | negligible at MVP scale | serverless fits |
| **Typical check (no expand)** | **~$0.0001** | **10k checks/day ≈ $1–3/day; 100k/month ≈ $30–100** |

Latency (measured, 79-item study run): Tier-1 p50 ≈ 618 ms, p95 ≈ 792 ms. Budget <5s is **end-to-end including preprocessing and any Tier-2 call** — measure the full path, not Tier-1 alone. Note: every image request runs TypeSafe long-context mode (slower than text-only).

Conclusion: running this free is plausible — confirmed by measured costs, not brochure math. Competitor paywalls are upsell strategy, not cost necessity. Stage 0 smoke test already done per cost-gating practice ($0.0108 / 79-item run).

## 9. Privacy & Legal Requirements

- **RA 10173 (Data Privacy Act):** explicit consent before storing/training on submissions; privacy policy at launch; data minimization; retention limits; NPC registration assessment if volume grows. **Provider-transmission consent** is required: sending redacted images to OpenRouter is itself processing under the Act.
- **Redaction before the Jev call is the default posture** — raw unredacted screenshots must never reach OpenRouter. Recommended architecture (§12.1): client-side redaction preview (user-drawn boxes) + server-side OSS digit-pattern backstop in our Vercel function, in-memory, before forwarding. Cloud redaction APIs rejected (third-party raw egress + cost). Redaction failure → **warn the user** (their call), never silently pass raw images through, never block without explanation.
- **Retention:** raw uploads are not persisted beyond the request lifecycle by default; redacted images persist only with explicit corpus consent.
- **RA 10175 (Cybercrime Prevention Act)** and **SIM Registration Act:** no public per-number accusations in v1; any future tagging must be aggregate-only ("47 people flagged this number") with reporter accountability (F3).
- FB content: never scrape; the app becomes the submission channel. Corpus items require submitter consent + redaction.
- Game items: zero real PII, hard requirement.
- Disclaimer on every verdict; no "guaranteed safe" language (Not Scam = "no obvious threat indicators found", isthisspam-style).

## 10. Success Metrics (MVP)

- Time-to-verdict p95 < 5s; check completion rate > 80% (no signup friction).
- Verdict quality: precision on Scam class ≥ 90% on held-out PH eval set (false accusations are costlier than misses); Invalid rate tracked, not suppressed.
- Game: ≥ 3 items/session average; label agreement ≥ 80% on seeded items.
- Flywheel: consented submission rate; corpus growth/week.
- North-star (later): weekly checks per user; share-rate of results (viral loop).

## 11. Roadmap

- **P0 — Eval-first study (separate repo, gates launch):** Stage 0 (live contract + smoke) **passed**; Stage 1 (synthetic scaffold, ~120 items / 79-item locked run) **passed — pipeline proven, classifier not**. **Stage 2 / real-corpus Taglish accuracy still pending and remains the go/no-go** (handoff §8). Includes the one-off multi-image ordering eyeball check against real captures.
- **P1 — Prototype (prompt-to-creation, throwaway OK):** PWA: upload/paste → preprocess (§7 constraints) → Jev verdict → static next-step templates. Validate latency, cost, multi-screenshot flow, and redaction approach on ~100 real screenshots.
- **P2 — MVP (web-first PWA):** F1 full result screen ("Why?" expand → Tier-2, context follow-ups, Report/Share CTAs) + F2 game with corpus-seeded items (§7.1 schema, human-authored explanations). Classifier-first launch rationale: the classifier alone is likely too thin to drive installs — the game is the engagement hook that gets first users testing. Android native deferred until PWA validates.
- **P3 — Flywheel:** consented corpus pipeline, game-as-labeling, model evals via benchmarking repo, marketing push ("promise ng lover → scam… pero hindi ganyang scam ang hanap namin").
- **P4 — Deferred:** F3 accounts + aggregate number tagging (revisit registration-gated explanations here), F4 training, F5 RPG game (Be Scam Ready-style), native Android app if warranted.

## 12. Open Questions

**Resolved:** platform = **web-first PWA** (native Android deferred); hosting = **Vercel** (decided — static frontend + serverless function backend, Hobby free tier; note 4.5MB function body limit → compress client-side per §7 clamps); Jev multi-image = **native, verified live** (one ordering eyeball check remains); abstention threshold = **0.5 on top probability** (tune on dev, freeze, record); Tier-2 = **on-demand behind "Why?" button, free, no registration gate in v1** (decided); OCR = not needed for classification; name = **modus** (decided); Web Share Target on iOS = **confirmed unsupported** → progressive enhancement, upload flow is the universal path.

**Open — decisions required:**
1. ~~Redaction architecture~~ — **DECIDED: two-layer, all-OSS** (client manual boxes burnt pre-upload + server-side tesseract.js digit-pattern backstop in the Vercel function; cloud APIs rejected — cost + third-party raw egress). Full spec: `SPEC.md` §6. Residual: measure backstop OCR against Vercel Hobby `maxDuration` in P1 (client-side fallback defined).
2. **Tier-2 model choice** — pending PH-language benchmark; latency budget (<5s end-to-end) can't be validated until picked.
3. **Game corpus authoring:** ≥100 items with human-written explanations + scenario_context — who writes them, and is 100 the launch bar? (Stage 2 corpus build now underway in `modus_decisions_gate` — overlaps heavily; same schema.)
4. **Data retention specifics:** how long redacted images persist without corpus consent; deletion/self-service removal flow.
5. 1326 hotline / PNP ACG partnership or official referral link feasibility.

## 13. References

- `SPEC.md` (this repo) — v1.0 implementation spec: screens, API contracts, preprocessing, two-layer redaction, privacy constraints, test plan
- `JEV_INTEGRATION_HANDOFF.md` (this repo) — verified API contract, image constraints, response parsing, cost/latency measurements, error handling
- Parent eval study repo: `modus_decisions_gate` (Stage 0/1 code: `evalgate/jev.py`, `contract.py`, `runlog.py`, `harness.py`)
- isthisspam.org + [Android app](https://play.google.com/store/apps/details?id=org.isthisspam.app)
- [Aura Spot the Scam](https://www.aura.com/resources/spot-the-scam)
- Trend Micro ScamCheck (Google Play)
- [Be Scam Ready (Google)](https://bescamready.withgoogle.com/intl/fil_ph/game)
- [Jev / System One — OpenRouter blog](https://openrouter.ai/blog/insights/what-is-jev/)
- [Google Messages Scam Detection](https://blog.google/security/new-ai-powered-scam-detection-features/)
- [DICT / 1326 National Anti-Scam Hotline](https://dict.gov.ph/news-and-updates/22749)
