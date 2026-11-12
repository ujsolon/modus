# PRD: modus — PH scam detection & education PWA

**Status:** Draft v0.4 — reconciled with the current F1 implementation; F2 and incomplete integrations are future scope
**Date:** 2026-11-11
**Owner:** DELL

### Current implementation snapshot

The repository currently implements the F1 screenshot checker, not the full product vision below. Treat the following as-built behavior as the baseline; planned requirements and release gaps are labeled separately.

- **Available:** browser file picker, paste and drag/drop; up to five images; numbered order with move buttons; client-side manual redaction; Jev verdict, static next steps, share/report/helpful actions, and an invalid-result path that lets users add screenshots.
- **Not currently available:** F2 scam-spotting game, submission corpus/storage, Android share target, and a user-facing camera-launch control. The camera file input exists but is not connected to a visible action. The manifest has no `share_target`.
- **Redaction gap:** manual boxes are burned into images in the browser. The server OCR backstop is opt-in and off by default. The app has not yet been deployed to Vercel; test the backstop and its hosting limits before production deployment. Until verified, the flow does not guarantee that all PII is removed before provider transmission.
- **Tier-2 gap:** the "Why is this a scam?" control is shown for scam verdicts, but Tier-2 is disabled by default. It is intended to be available for launch; enable and validate it before launch.
- **Consent gap:** consent is required before analysis and stored in localStorage. The privacy statement should clearly explain that images are sent to OpenRouter; the in-app notice currently names the provider. Unchecking the box now clears the stored value (fixed 2026-11-11).
- **Open accessibility finding:** redaction currently requires pointer-dragging on a canvas. Canvas labels do not provide keyboard access to draw, position, or adjust redaction boxes. Add and test a keyboard-accessible redaction method before claiming the redaction flow is accessible.
- **Validation gate:** the real-PH-corpus accuracy study is still pending. Contract and synthetic-pipeline checks do not establish classifier accuracy; this remains a public-launch gate, not a prerequisite to building the existing prototype.

### Code review results (2026-11-11)

A code review across architecture, API/end-to-end behavior, and privacy/security identified 6 findings. 4 were fixed; 2 are accepted as v1 limitations.

**Fixed:**

| # | Finding | Fix |
|---|---------|-----|
| 3 | Tier-2 explanation endpoint had no spend or rate guard | Added `getDailyCost` pre-call check + `addDailyCost` post-call recording (shares daily cap with `/api/check`) |
| 4 | Phone regex missed space/hyphen-formatted numbers and OCR word splits | Updated regex to `/(?:\+63[\s-]?\|0[\s-]?)?9(?:[\s-]?\d){9,10}/g`; handles compact, formatted, and OCR-split numbers. Added tests for all split patterns (27/27 passing) |
| 5 | Cancel button didn't prevent late results from overwriting the UI | Replaced shared boolean with `checkGeneration` counter; each `submitCheck` call captures its generation and only applies results if it still matches. Relabeled button to "Edit redactions" with honest aria-label |
| 6 | Unchecking consent didn't clear localStorage | Added `localStorage.removeItem(CONSENT_KEY)` on uncheck |

**Accepted v1 limitations:**

| # | Finding | Rationale |
|---|---------|-----------|
| 1 | Daily cost cap is not a hard cap (race condition, per-process memory without Redis) | In-memory cap is best-effort on serverless; OpenRouter account-level spend limit is the real backstop. Redis adds shared state but the same check-then-record race remains. Acceptable for low-traffic v1 launch |
| 2 | OCR redaction backstop cannot process JPEG input (`PNG.sync.read` fails on JPEG) | Needs `sharp` swap, which must be tested in the actual Vercel deployment environment for bundling, cold start, and OCR time impact before implementing. Manual client-side redaction is the active layer; server backstop is opt-in and off by default |

### Testing & correctness review (2026-11-11)

The existing suite covers parser/verdict rules, retry classification, cost estimation, redaction target selection, and image-dimension calculations. It does not yet exercise the API handlers or the main browser flows.

| # | Coverage gap | Status / next step |
|---|--------------|--------------------|
| 1 | API handler tests: request validation, consent, cost cap, redaction acknowledgement, and verdict/error branches | **Done (2026-11-12).** `tests/api-handler.test.mjs`: 25 tests across /api/check, /api/explain, /api/feedback using mock mode — no live provider calls. |
| 2 | Browser flow tests: upload, screen transitions, consent persistence, focus, and redaction interactions | **Deferred until after the deck.** Manual browser checks are the interim validation. |
| 3 | Image pipeline behavior: pixel verification for `burnBoxes` and budget/format behavior for `fitToBudget` | **Partially done (2026-11-12).** `fitToBudget` budget/floor/throw behavior now has mock-canvas tests. `burnBoxes` pixel verification still deferred until after the deck. |
| 4 | OCR result → bounding-box mapping and image re-encoding | **Open; deferred until after the deck.** Current tests cover target-selection rules only; add focused coverage when the OCR path is next changed or hardened. |
| 5 | Contract parity check currently compares selected fragments rather than complete strings | **Done (2026-11-12).** Test now extracts and compares the complete Python criteria strings (adjacent-literal concatenation) against the JS exports. |
| 6 | E2E smoke script uses a machine-specific absolute fixture path | **Done (2026-11-12).** `scripts/e2e-check.mjs` accepts the image path via CLI arg or `E2E_IMAGE` env var, with the old path as fallback. |

### Performance & reliability review (2026-11-12)

| # | Finding | Resolution |
|---|---------|-----------|
| 1 | `fitToBudget` final fallback could return an over-budget payload (no size check after last downscale) | **Payload safety fixed; edge case remains.** Progressive downscale re-checks encoded size and throws rather than returning an over-budget payload. However, floor-scale rounding can stop early even when a nearby integer dimension pair satisfies both Jev minimum constraints (e.g. 257×307 rounds to 256×306, just under MIN_AREA). Add awkward-aspect/rounding tests and adjust the search before calling convergence complete. |
| 2 | OCR + retries could exceed the serverless `maxDuration` (per-attempt 60s timeout × 3 attempts + backoff) | **Partially mitigated; deadline is not a hard bound yet.** The handler budgets provider attempts and backoff under `FUNCTION_BUDGET_MS` (55s default, 2s response reserve). OCR checks its deadline before each image, but an active `worker.recognize()` is not interrupted and may overrun. `/api/explain` applies `AbortSignal.timeout`, but its 5s minimum can exceed the remaining time. Harden both timeout paths and test them. Vercel plan check: Hobby supports up to 300s function duration (Vercel docs, Aug 2026), so `maxDuration: 60` is safe. **Pre-production gate: test timeout paths with `REDACTION_BACKSTOP_ENABLED=1` in Vercel.** |
| 3 | Full-resolution image decode before dimension clamping creates browser memory pressure on low-end phones | **Deferred until after the deck.** Fix requires `createImageBitmap` resize options (inconsistent browser support) and cross-browser testing. |

**Verification note (2026-11-12):** A current `npm test` run confirms 55/55 passing. An earlier 52/52 report was stale/incomplete; 55 is the current suite total.

### Maintainability & general coding review (2026-11-12)

| # | Finding | Status / next step |
|---|---------|--------------------|
| 1 | Strict TypeScript check fails: unused `directionBox` and an impossible comparison of `evidence_state` with `'low'` | **Fixed (2026-11-12).** Removed the unused helper and the dead `'low'` branch in `verdictLabel` (a scam verdict can only be `high`/`moderate` per `_verdict.js`; confidence tier is already conveyed by the evidence line). `npx tsc --noEmit` passes; added `npm run typecheck` script. |
| 2 | Redis REST calls ignore HTTP/API errors and default missing `result` to zero | **Fixed (2026-11-12).** All Upstash calls go through a shared `redisCommand` that checks HTTP status and error bodies; `INCRBYFLOAT`/cost-key results are validated as finite numbers. Failures now throw (fail-closed 500) instead of silently reading as zero cost. Redis remains unused in v1; re-test error paths before enabling it. |
| 3 | Request-body parsing is duplicated in all three API handlers | **Fixed (2026-11-12).** Extracted to `api/_body.js`; check/explain/feedback import the shared `getBody`. |
| 4 | `src/main.ts` combines state, image ingestion, screen rendering, and event wiring in one large module | **Non-blocking maintainability debt.** Keep current behavior stable for the deck; consider extracting screen/render modules with focused tests afterward. |

### Deployment & operations review (2026-11-12)

No live Vercel project settings or deployment were available to inspect; confirm these items in the target project before production.

| # | Finding | Status / next step |
|---|---------|--------------------|
| 1 | Deployment instructions say to set the same variables as `.env.example`, whose defaults are `MOCK_JEV=1`, Tier-2 disabled, and the redaction backstop disabled. The server also defaults to mock mode when `MOCK_JEV` is absent. | **Conditional production blocker.** Explicitly set `MOCK_JEV=0` and a server-only `OPENROUTER_API_KEY`; verify a real provider response before launch. Set `TIER2_ENABLED=1` and `TIER2_MODEL` if on-demand generative explanations are part of launch scope. Never copy mock defaults to Production. |
| 2 | Daily cost accounting falls back to process-local memory when Redis credentials are absent; it is best-effort, not a shared cap in serverless. | **Operational risk; accepted for low-traffic v1.** Configure an OpenRouter account-level spending limit; configure both Upstash variables only if shared app-side accounting is required. |
| 3 | README says Tesseract redaction is local-only and does not run in Vercel, while performance review lists a Vercel test with `REDACTION_BACKSTOP_ENABLED=1` as a pre-production gate. | **Deployment validation open.** README corrected (2026-11-12): the backstop is now described as unverified on Vercel, not incompatible. Remaining decision: run the Vercel test before launch, or explicitly accept client-side redaction as the launch protection (the unavailable/acknowledgement path already covers it). |
| 4 | No production monitoring/alerting or operational response procedure is documented for upstream failures, ambiguous billing, cost-cap errors, or Redis failures. | **Non-blocking for deck; define before public launch.** Specify where to inspect function logs and provider spend, who responds, and how to disable live calls quickly. |

**Triage outcome (2026-11-12):** no code changes required — typecheck, 55/55 tests, build, and Redis fail-closed behavior all verified. The README wording in finding 3 is fixed; every remaining item is deployment-time configuration or a launch decision (Production env with `MOCK_JEV=0` + real key + one verified live response, Tier-2 scope, OpenRouter account-level spend limit, backstop disposition, monitoring notes).

### Full code review suite — required before the next major deployment

Before the next major deployment, repeat and close out the full review across all eight areas below. Record findings, decisions, fixes or accepted risks, and verification evidence here. Existing area reviews and deferred issues above are useful context, but do not by themselves count as a deployment sign-off.

1. **Architecture & boundaries** — frontend/backend responsibilities, module structure, dependency direction, and state management.
2. **API & end-to-end correctness** — request/response contracts, validation, verdict and abstention behavior, errors, retries, and cancellation.
3. **Privacy & security** — image handling and redaction, consent, provider transmission, secrets, logging, abuse, and cost limits.
4. **UI/UX & accessibility** — core flows, mobile behavior, keyboard/screen-reader support, error and loading states, and honest verdict wording.
5. **Testing & correctness** — important-path and edge-case coverage; tests should catch regressions rather than merely mirror implementation.
6. **Performance & reliability** — image processing, payload limits, latency, memory use, timeouts, and degraded-service behavior.
7. **Maintainability & general coding** — readability, types, duplication, error handling, conventions, and unnecessary complexity.
8. **Deployment & operations** — environment configuration, hosting assumptions, service-worker behavior, monitoring, and release readiness.

---

## 1. Problem & Context

- Large PH info leaks (early Nov 2026 and preceding weeks) make sender verification of messages critical — scammers now possess real personal data, so "they know my name" is no longer a trust signal.
- Filipinos already share scam conversations on Facebook as informal warnings; there is no dedicated, structured submission channel.
- Platform spam filters (Google Messages Scam Detection) are English-first, on-device, and do not cover Messenger, Viber, or Taglish/regional-language social engineering.
- **Positioning: "the screen after the spam filter"** — the human-facing second opinion for conversations that reach the user anyway.

## 2. Goals

1. Provide PH users with a fast screenshot-based second opinion on suspicious conversations (F1, implemented prototype).
2. Validate real-world PH-language scam detection and make privacy/consent behavior safe and accurate before public launch.
3. Explore public education and a consented corpus as future work; the game → labels → training-data flywheel is not part of the current app.

## 3. Non-Goals (v1)

- No user accounts / sign-in for core features.
- No native Android app in v1 — **PWA/web-first**; native revisited only if validation shows share-sheet/redaction needs demand it.
- No Tier-2 explanation call during the initial check. The current UI exposes an on-demand explanation control for scam verdicts, but the service is disabled by default and must be enabled and validated before it is represented as available.
- No F2 game or corpus pipeline in the current F1 scope; these remain future features, not current MVP capabilities.
- No public tagging of specific numbers or persons (deferred; defamation + SIM Registration Act exposure).
- No RPG-style narrative game (deferred; marketing phase 2).
- No real-time inbox integration / SMS interception (platform-restricted, privacy-heavy).
- No claim of certainty: verdicts are probabilistic second opinions, always with limitations shown.

## 4. Target Users

- **Primary:** PH mobile users (mobile-browser-first, PWA) who receive suspicious SMS/Messenger/Viber messages and currently ask friends or FB groups "scam ba ito?"
- **Secondary:** Family members checking on behalf of less tech-savvy relatives (OFW families, elderly).
- **Future (game):** Students / casual users who may enjoy quiz content; not served by the current app.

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

**Current flow (web-first PWA):** user opens web app → accepts the consent checkbox → adds 1–5 screenshots (file picker, paste, or drag/drop) → manually draws redaction boxes, which are burned into the image in the browser → image preprocessing → Jev verdict → result screen. No signup or account. The privacy statement must clearly explain that screenshots are sent to OpenRouter; the current in-app notice names the provider. There is no wired camera-launch control or Android Web Share Target in the current app. A camera input element exists but is not reachable through a visible control.

**Planned integration:** investigate and verify camera capture and Android Web Share Target before an Android launch; neither is currently wired. Web Share Target is unsupported on iOS Safari ([WebKit #194593](https://bugs.webkit.org/show_bug.cgi?id=194593)), so upload remains the universal fallback. The app is not yet deployed to Vercel; test the optional server-side redaction backstop in the intended hosting environment before production and do not promise complete redaction until verified (see §9).

**Multi-screenshot input:**
- Accept **1–5 screenshots** per check (MVP limit). One screenshot often cuts off a mobile thread; multi-input is a first-class path, not an edge case.
- **Order = chronological, user-controlled.** Default to selection order; the current UI uses numbered badges and move-earlier/move-later buttons (not drag-to-reorder). No auto-sorting — timestamps are frequently cropped out.
- Guidance at upload: "Include the sender header (name/number) and as much of the thread as you can."
- Limit rationale: Jev input cost scales linearly (**measured: 5 images ≈ $0.00025 total** — trivial), latency budget, mobile UI simplicity. Revisit limit based on Invalid-rate data.
- `Invalid` / low-confidence verdicts CTA **"Add more screenshots"** rather than dead-ending.

**Result screen contains:**
1. **Verdict:** `Scam` / `Not Scam` / `Invalid` (insufficient evidence — blurry, cropped, no message content).
2. **Evidence state:** the current UI shows qualitative Filipino evidence text and does not display a numeric probability. "Sigurado" is understood by native Filipino speakers as highly confident; use it for the high-evidence state, not as a guarantee of correctness. Never present Jev's API `confidence` field as scam probability. Invalid results require more context.
3. **What to do now:** static per-verdict templates (v1.0), including *verify via another channel* (call the official number, check with the original sender) — the follow-up action isthisspam's quiz lacks.
4. **"Why is this a scam?"** intended for launch as an on-demand Tier-2 LLM call (not part of the initial check), producing 2–4 red-flag bullets and `scam_type`. It is free and requires no registration. The current UI shows the control for scam verdicts, but Tier-2 is disabled by default; enabling it and validating model/language quality are launch requirements.
5. **Invalid/low-evidence follow-up:** the current Invalid path offers "Add more screenshots" and keeps existing images. Asking for sender/platform context is not implemented and remains a possible future improvement.
6. **CTAs:** current non-Invalid results offer Report, Share, and helpful feedback; the Invalid result instead offers "Add more screenshots." Reporting currently shows static contact details.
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

### F2 — Scam or Not Scam (future game; not implemented)

- **Status:** Not present in the current app. Treat this as post-F1 validation scope, not as a shipped MVP feature.
- Given a (redacted) screenshot **with scenario context** (who claims to be who, what preceded it), user chooses: **Scam 🚫 (block icon)** or **Not Scam 💬 (reply icon)**.
- After answer: correct verdict + red-flag bullets + **"X% of users spotted this correctly"** (Aura-style social proof) + one-line lesson.
- Corpus seeded from: manually cleaned FB-shared scam convos (user-submitted to us, not scraped), anonymized F1 submissions (with consent), and curated synthetic examples.
- **Post-answer explanations are human-authored in the curated corpus** (red flags + scenario_context per item) — the game has no Tier-2 dependency and works fully offline-model-wise.
- **Every answer is an annotation** → labeling pipeline for F4 (model training). Track per-item agreement; low-agreement items get review, not blind training use.
- **PII obfuscation is a hard priority** — no real names/numbers/faces visible in game items, ever.
- No account needed; optional local streak/score.

### UI Layout (both features — keep it simple)

The F2 panel below is a future concept only; the current app contains F1 and has no game screen.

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

## 7. Architecture (as-built F1 and planned extensions)

```
[PWA client — browser]
  file picker / paste / drag-drop (1–5 images, user-ordered)
  → manual client-side redaction boxes (burned into image pixels)
  → image preprocessing (verified API constraints):
      webp/HEIC → PNG/JPEG only · EXIF rotate-then-strip (API does NOT apply EXIF)
      clamp sides to 256–1,568 px · total pixels 78,400–2,458,624
      ≤16 MiB/image · ≤32 MiB body · base64 data-URL encode
  → POST to backend — client NEVER calls OpenRouter directly (key is server-side only)
[Backend — stateless]
  → optional server OCR redaction backstop (off by default; Vercel hosting not yet tested)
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
  current F1: no image corpus or game pipeline
  future: consented submissions → redacted corpus → game items → training/eval sets
```

**OCR for classification:** not needed — Jev accepts images natively and multi-image is verified live. Tesseract is not used for classification. The current code has an optional Tesseract server redaction backstop, disabled by default; Vercel hosting has not yet been tested. Manual client redaction is the active layer; this is a release concern because it cannot ensure users covered every sensitive field.

**Jev vs LLM-based classification: validated at contract level, not yet at accuracy level.** The live smoke test (Stage 0) verified endpoint, schema, image handling, probabilities, cost, and latency; Stage 1 proved the pipeline on a synthetic scaffold. **Tagalog/Taglish accuracy and real-corpus precision remain unverified** (handoff §8) — this is still the go/no-go gate for launch. The hybrid stands with one change: Tier-2 is now on-demand via the "Why?" button, not automatic.

### 7.1 Eval-First Model Study (P0 — separate repo)

**Decision: finish the study before public launch.** The F1 prototype already exists; the study gates claims and public release, not prototype development. The riskiest assumption remains decision-model performance on common PH scams. The study lives in a **separate sibling repo** (research lifecycle, sensitive corpus with its own consent/redaction pipeline, plugs into the existing PH-language LLM benchmarking initiative). This repo stays product-only.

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

- **RA 10173 (Data Privacy Act):** provider-transmission consent is required before images are sent to OpenRouter. A privacy policy, data minimization, retention limits, and NPC registration assessment if volume grows remain requirements.
- **As-built redaction:** user-drawn boxes are burned into the image in the browser. Server OCR redaction is optional and off by default. The app has not yet been deployed to Vercel, so hosting compatibility and performance remain to be tested before production. Until the backstop and end-to-end redaction behavior are verified, do not claim all PII is removed before OpenRouter transmission. If optional redaction tooling is enabled but unavailable, the API warns and offers an acknowledgement flow rather than silently proceeding.
- **Retention:** current F1 does not persist images as a corpus; uploaded images are processed for the request and also retained in the browser's in-memory session for the result/gallery and optional explanation request. Verify provider-side retention terms and document them before launch.
- **RA 10175 (Cybercrime Prevention Act)** and **SIM Registration Act:** no public per-number accusations in v1; any future tagging must be aggregate-only ("47 people flagged this number") with reporter accountability (F3).
- FB content: never scrape; the app becomes the submission channel. Corpus items require submitter consent + redaction.
- Game items: zero real PII, hard requirement.
- Disclaimer on every verdict; no "guaranteed safe" language (Not Scam = "no obvious threat indicators found", isthisspam-style).

## 10. Success Metrics (MVP)

- Time-to-verdict p95 < 5s; check completion rate > 80% (no signup friction).
- Verdict quality: precision on Scam class ≥ 90% on held-out PH eval set (false accusations are costlier than misses); Invalid rate tracked, not suppressed.
- Game: future metric, applicable only after F2 launches (≥ 3 items/session average; label agreement ≥ 80% on seeded items).
- Flywheel: future metric after corpus consent/storage is designed and implemented.
- North-star (later): weekly checks per user; share-rate of results (viral loop).

## 11. Roadmap

- **P0 — F1 prototype (current):** implemented PWA screenshot flow, client preprocessing/redaction, Jev verdict, static next steps, and result actions. Not all planned integrations are wired; see the current implementation snapshot above.
- **P1 — Release readiness:** Stage 0 (live contract + smoke) **passed**; Stage 1 (synthetic scaffold, ~120 items / 79-item locked run) **passed — pipeline proven, classifier not**. **Stage 2 / real-corpus Taglish accuracy remains pending and is a public-launch go/no-go** (handoff §8). Also test redaction in the intended hosting environment, ensure the privacy statement clearly discloses OpenRouter, enable and validate Tier-2 for launch (cost guard added), and run the multi-image ordering check on real captures. Consent withdrawal behavior is fixed (2026-11-11).
- **P2 — F1 launch:** after release gates, ship the web-first checker with accurate privacy disclosures, validated verdict language, and reliable explanation availability.
- **P3 — F2 and education:** F2 and the consented corpus remain intended future product scope, not part of the current F1 checker. Define timing, author its corpus/context, and establish safe, consented sourcing before building.
- **Android launch readiness:** before an Android launch, investigate and verify camera capture and Android share-target integration; these are not currently wired and are not assumed to be needed for the current web-first F1 scope.
- **P4 — Flywheel and deferred features:** only after privacy/legal design and validation, consider consented corpus storage, game-as-labeling, model training, accounts, aggregate number reporting, RPG game, and native Android.

## 12. Open Questions

**Resolved:** platform = **web-first PWA** (native Android deferred); planned hosting = **Vercel** (static frontend + serverless function backend; note body-size limits and client compression; app not yet deployed there); Jev multi-image = **native, verified live** (one ordering eyeball check remains); abstention threshold = **0.5 on top probability**; Tier-2 intended to be **available on-demand at launch, free, and without registration**, but disabled by default in the current configuration; OCR is not used for classification; name = **modus**. Android share target and camera launch are not wired in the current app and need assessment before Android launch.

**Open — decisions required:**
1. **Redaction release posture:** test the optional server backstop and its compatibility/performance in the intended hosting environment before production; decide whether it meets the launch requirement or needs an alternative. Never imply complete automatic PII removal without verification.
2. **Tier-2 model choice and validation** — pending PH-language benchmark; choose and enable a launch-ready model, then validate explanation quality and latency.
3. **F2 timing and corpus authoring:** F2 remains intended future scope. Decide when to build it and, if approved, who writes its initial items and whether 100 items is the launch bar.
4. **Data retention specifics:** how long redacted images persist without corpus consent; deletion/self-service removal flow.
5. 1326 hotline / PNP ACG partnership or official referral link feasibility.
6. **Keyboard-accessible redaction:** add a non-pointer method to select and adjust redaction regions, then verify the complete flow with keyboard-only use and assistive technology.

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
