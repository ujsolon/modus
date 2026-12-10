# PRD: modus — PH scam detection & education PWA

**Status:** Draft v0.4 — reconciled with the current F1 implementation; F2 and incomplete integrations are future scope
**Date:** 2026-11-28
**Owner:** DELL

### Current implementation snapshot

The repository currently implements the F1 screenshot checker, not the full product vision below. Treat the following as-built behavior as the baseline; planned requirements and release gaps are labeled separately.

- **Available:** browser file picker, paste and drag/drop; up to ten images; numbered order with move buttons; client-side manual redaction; Decider:free verdict in Production, static next steps, share/report/helpful actions, and an invalid-result path that lets users add screenshots.
- **Not currently available:** F2 scam-spotting game, submission corpus/storage, Android share target, and a user-facing camera-launch control. The camera file input exists but is not connected to a visible action. The manifest has no `share_target`.
- **Redaction gap (accepted for v1):** manual boxes are burned into images in the browser. The app is live-configured at `https://modusph.vercel.app` with Decider:free. A synthetic production test with the server OCR backstop enabled returned `504` at the 60-second function limit (2026-11-28), so the backstop remains disabled. The user explicitly accepted client-side-only redaction; the flow does not guarantee that all PII is removed before provider transmission, and the privacy notice now says so.
- **Tier-2 gap:** the "Why is this a scam?" control is shown for scam verdicts and serves a static guidance panel (Tier-2 disabled). Decision 2026-12-06: keep the static panel; the real image-specific Tier-2 call is a future feature, not a launch blocker.
- **Consent disclosure:** consent is required before analysis and stored in localStorage. Both privacy surfaces name OpenRouter and Decider:free, explain client-side-only redaction, and state that the current static “Why?” panel does not send images to a second model. Unchecking the box clears the stored value.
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
| 1 | API handler tests: request validation, consent, cost cap, redaction acknowledgement, and verdict/error branches | **Done (2026-11-12); extended (2026-11-29).** `tests/api-handler.test.mjs`: 55 tests across /api/check, /api/explain, /api/feedback, /api/remedy (scam-type + message-type branches) and the MODEL_ARM keyword switch, using mock mode — no live provider calls. |
| 2 | Browser flow tests: upload, screen transitions, consent persistence, focus, and redaction interactions | **Partially done (2026-11-28).** `tests/redaction.test.mjs` covers touch coordinate mapping, primary-pointer ownership, post-Clear array replacement, two-finger scrolling, document-scroll fallback, cancellation, lost capture, and screen-specific canvas `touch-action` rules. A local mock-mode browser DOM check also verified the Back–Undo–Submit footer and Undo/Clear state. Full upload/redaction browser-flow and on-device mobile verification remain manual. |
| 3 | Image pipeline behavior: pixel verification for `burnBoxes` and budget/format behavior for `fitToBudget` | **Partially done (2026-11-12).** `fitToBudget` budget/floor/throw behavior now has mock-canvas tests. `burnBoxes` pixel verification still deferred until after the deck. |
| 4 | OCR result → bounding-box mapping and image re-encoding | **Open; deferred until after the deck.** Current tests cover target-selection rules only; add focused coverage when the OCR path is next changed or hardened. |
| 5 | Contract parity check currently compares selected fragments rather than complete strings | **Done (2026-11-12).** Test now extracts and compares the complete Python criteria strings (adjacent-literal concatenation) against the JS exports. |
| 6 | E2E smoke script uses a machine-specific absolute fixture path | **Done (2026-11-12).** `scripts/e2e-check.mjs` accepts the image path via CLI arg or `E2E_IMAGE` env var, with the old path as fallback. |

**Mobile redaction regressions (2026-11-28):** the first mobile fix added `touch-action: none` so a one-finger drag could not be claimed as a page scroll; it was committed and deployed. User testing then found a P1 stale-array bug: Clear replaced `item.boxes`, while `wireRedact` retained the old array, so later boxes were neither displayed nor submitted. The handler now reads the current array at pointer commit. The same testing found full-width images difficult to scroll, so one finger still draws while two fingers on an image scroll the active container (`.body`, or the document when needed), without changing the visual layout; the user confirmed the two-finger gesture works. A follow-up restores native one-finger vertical scrolling on uploaded images in the add screen (`pan-y pinch-zoom`) while keeping redaction canvases at `none`, enlarges the direction instruction to 16px — the consent card now shares that same instruction style so edits carry over to both — and replaces per-card Undo with a fixed Back–Undo–Submit footer; Clear remains per image and global Undo disables when no boxes remain. `tests/redaction.test.mjs` covers the regressions, scroll fallback, and screen-specific touch rules; 65/65 tests, typecheck, and build pass. A local mock-mode browser DOM check verified the computed touch actions, instruction size, footer order, and Undo/Clear/Back behavior. Native one-finger touch scrolling and real-device retesting remain pending, and this follow-up is not deployed.

**Results screen: on-demand scam-type remedies + screenshot viewer (2026-11-28):** at the user's explicit request, "What to do now" (scam verdicts) now runs a separate `POST /api/remedy` Decisions choice call over the provisional 13-label taxonomy from `modus_decisions_gate/CLASSIFICATION_HANDOVER.md` §3 — the handover §6 fallback (b) "separate Jev call for type". The frozen verdict contract (`api/_criteria.js`, `/api/check`) is untouched; bundling a type question into the check was rejected because of the measured verdict-regression risk. First expand triggers the call with a visible loading state; the answer is cached per check, so re-expanding never re-sends. Refusal, abstention (top probability < 0.5), or a contract violation falls back to the generic scam steps with an honest note; transport failures show the generic steps plus a retry action. All remedy wording is versioned server-side (`api/_remedy.js` `REMEDY_STEPS`, keyed by type, with PH reporting channels); the model returns classifications only. A best-guess type (0.5–0.6) carries a hedging note — low confidence never produces "ignore it". Mock mode (`MOCK_SCAM_TYPE`, default `investment`) exercises every branch with no billing. Submitted screenshots are now clickable and open a full-size viewer with Prev/Next and a Back / Edit redactions footer; Edit returns to the redaction screen with items and boxes intact. "Why is this a scam?" is unchanged per user instruction. Privacy and help copy disclose the additional same-provider transmission. This adopts the provisional taxonomy ahead of the handover §10 exit criteria on the user's explicit decision; live 13-label feasibility and accuracy remain unverified, and the user runs live checks. 1326 is named without agency attribution pending the CICC/DICT verification. 78/78 tests, typecheck, and build pass. Not deployed.

**Results screen follow-up (2026-11-29):** four user-requested enhancements. (1) The processing screen's "Edit redactions" button moved from an inline centered button into the standard fixed `.actions` footer, matching every other screen's button nav. (2) Not Scam results now show a "What is this then" accordion with the same display/behavior as "What to do now": first expand runs a separate Decisions choice call over a new PROVISIONAL 8-label message taxonomy (`api/_classify.js`: personal, bank_alert, delivery, promo, service_notice, work_school, government, other), served by the same `/api/remedy` endpoint branched on verdict; refusal/abstention falls back to the generic not_scam steps with a note. This taxonomy has no gate-repo source yet — it is authored here and remains provisional pending collected data. (3) The Not Scam "Why is this a scam?" slot became a belief-feedback card, "Do you think this is a scam?" with ✓ Yes / ✕ No (the user's first option; chosen over showing scam flags on a not-scam verdict because it captures the dangerous false-negative signal and needs no Tier-2). The answer posts `user_says_scam` to `/api/feedback` (now accepts boolean `helpful` and/or `user_says_scam`), is logged without images, and shows a thanks state. (4) Clarified: the remedy panel is not hardcoded — `/api/remedy` runs on every first expand, but Vercel preview has `MOCK_JEV=1`, so the mock branch returns a deterministic type (`MOCK_SCAM_TYPE`, default investment; `MOCK_MESSAGE_TYPE`, default personal). The panel now shows an inline "Mock classification — canned answer, no provider call" note whenever the response is mock, so the canned answer is self-evident. Live classification only runs where `MOCK_JEV=0`; the user runs those checks. 86/86 tests, typecheck, and build pass. Not deployed.

**Invalid-state redesign + 10-image cap implemented (2026-11-29):** the user found the invalid ("Can't tell yet") result screen outdated and the five-image cap inconsistent with the recorded 2026-11-24 ten-image decision (the decision WAS captured here at the multi-input item; SPEC and code were stale). Changes, all at the user's explicit request: (1) "What to do now" on invalid verdicts is now the same accordion component as the other verdicts but **expanded by default** (the one deliberate exception to the collapsed-by-default rule), containing the intro "To get better results" and exactly three bullets: add more screenshots of the full conversation; include earlier messages; re-take blurry or cropped screenshots. The previous sender-header bullet was removed per the user's exact list (`NEXT_STEPS.invalid` in `api/_templates.js`, locked by a test). Invalid accordions only toggle — they never trigger a classification call. (2) The large "Add more screenshots" primary button was removed; a dashed 72px **plus tile** now follows the submitted thumbnails in the gallery — on **all verdicts** (user follow-up, same day: scam and not_scam too, not just invalid) — and returns to S1 with existing items kept. (3) The image cap was raised **5 → 10** everywhere: client (`MAX_IMAGES`, help/privacy copy), `/api/check`, `/api/remedy`, `/api/explain`, SPEC.md, README. `fitToBudget` already budgets the total payload (3.9M base64 chars) regardless of count, so ten images compress to fit. (4) The icon action bar (Share / Report / Privacy / Helpful) now renders on invalid results too, replacing the disclaimer-only footer; the disclaimer line remains. Gallery answer for many images: 72px square thumbnails in a flex-wrap grid (~5 per row at the 480px app width), each opening the full-size viewer with Prev/Next. 87/87 tests (new: accepts 10 images; rejects 11; invalid copy locked), typecheck, and build pass. Not deployed.

**Not Scam simplification (2026-11-29, later same day):** at the user's request, the "Do you think this is a scam?" ✓/✗ belief-feedback card was removed from Not Scam results (superseding item 3 of the earlier 2026-11-29 follow-up); the frontend no longer sends `user_says_scam` — the `/api/feedback` endpoint still accepts the field and its tests remain, so the signal can return without an API change. The gallery plus tile now appears on all verdicts (see above). The Not Scam limitation line ("No obvious threat indicators found. Not a guarantee of safety.") now uses the same typography as the direction/consent instruction cards (16px, line-height 1.45; `.limitation` in `src/styles.css`), keeping its amber warning color; error `.limit` copy elsewhere stays 13px. Help copy updated. Tests, typecheck, and build pass. Not deployed.

**Guidance copy + list style (2026-11-29, latest):** (1) On Not Scam results, when the message classification is `other` or falls back (refusal/abstention → null type), the expanded body no longer heads with "What to do now" / "Hard to place — what this is"; it shows "No straightforward scam type" + "General guidance below." followed by the generic not_scam bullets (user-specified copy; `NEXT_STEPS.not_scam` already matched verbatim). The accordion header stays "What is this then" (label stability). (2) All guidance expandables (scam, not_scam, invalid) now render **bulleted** lists instead of numbered — `ul.steps` with a 6px round marker in `--primary` red, replacing the CSS counter numbering; steps are guidance, not a strict sequence. (3) Feedback-mechanism status confirmed for the user: the Helpful? heart posts `helpful: true` to `/api/feedback` and is logged via `logRequest` (request_id + verdict + ts, no images), covered by SPEC §9.5 and handler tests — but it is one-way (positive-only, no "not helpful" option), and with Redis unused in v1 (perf review finding 2) rows live in per-instance memory and are effectively lost on Vercel; durable collection needs the Upstash env vars set, and there is no readout/aggregation view yet. Retention window remains an open item (SPEC §13.6). 87/87 tests, typecheck, and build pass. Not deployed.

**MODEL_ARM keyword switch (2026-11-29, latest):** at the user's proposal, model switching is now keyword-driven instead of raw-slug-only. `api/_models.js` maps six decision-arm keywords — `decider` (pplx-decider-v1.3:free, Production default), `decider12`, `luna` (gpt-6-luna-decisions), `jev`, `msdec`, `gemini` — to their OpenRouter slugs (arm list verified against pasya-scam FINDINGS S1). `MODEL_ARM` wins over `JEV_MODEL` when set; `JEV_MODEL` remains the arbitrary-slug escape hatch; the code default stays `typesafe/jev-1.14` when neither is set. Unknown keywords and the three chat benchmark arms (`luna-text`, `qwen`, `control` — chat-completions models the Decisions-only app cannot serve without a new adapter) fail loudly: `/api/check` and `/api/remedy` return `500 config_error` with the known-arm list, even in mock mode — never a silent fallback. The switch applies to both verdict and classification calls (both use `cfg.model`); mock payloads now report `<configured-slug>-mock` so the simulated arm is visible. Per-arm quirks are already satisfied: MS-Dec gets non-empty criteria prose; Gemini's raw-probability `confidence` is never displayed; frozen verdict criteria are arm-independent. **Provisional caveats:** the 0.5 abstention threshold was tuned on Jev and per-arm calibration is unmeasured; live arm accuracy on Taglish screenshots is unverified (the user runs live checks). Chat-arm adapter explicitly out of scope (user chose the 6-keyword option). 96/96 tests (9 new: keyword map, precedence, fallback, loud rejection, handler 500s, mock slug), typecheck, and build pass. Not deployed.

**Env-var rename to arm-neutral names (2026-11-29, latest):** at the user's request, the Jev-era variable names were renamed now that the app serves multiple decision arms. Canonical names: `MOCK_MODE` (was `MOCK_JEV`), `MODEL_SLUG` (was `JEV_MODEL`), `OPENROUTER_BASE_URL` (was `JEV_BASE_URL`), `PROVIDER_MAX_ATTEMPTS` (was `JEV_MAX_ATTEMPTS`), `PROVIDER_TIMEOUT_MS` (was `JEV_TIMEOUT_MS`), `MODEL_PRICE_PER_M_INPUT` (was `JEV_PRICE_PER_M_INPUT`). Unchanged: `OPENROUTER_API_KEY`, `MODEL_ARM`, `MOCK_VERDICT`, `MOCK_SCAM_TYPE`, `MOCK_MESSAGE_TYPE`, `ABSTENTION_THRESHOLD`, `DAILY_COST_CAP_USD`, `REDACTION_BACKSTOP_ENABLED`, `TIER2_*`, `UPSTASH_REDIS_REST_*`, `FUNCTION_BUDGET_MS`, `OCR_BUDGET_MS`, `MIN_ATTEMPT_MS`, `PORT`. **Migration safety:** the legacy names are still read as deprecated aliases (canonical wins when both are set) because production/preview Vercel envs and local `.env` files still use the old names — a clean break would silently flip production to mock mode (`MOCK_MODE` defaults to 1). The user migrates Vercel envs themselves; aliases should be removed once migration is confirmed. `.env.example` rewritten with grouped, accurate descriptions; README, SPEC §4/§10, handler error copy, and dev-server banner updated; internal `cfg.mockJev` field renamed `cfg.mockMode`. 99/99 tests (3 new alias tests), typecheck, and build pass. Not deployed.

**Env migration complete + Not Scam fallback copy corrected (2026-11-29, latest):** the user redeployed, verified production with both name sets, then deleted all legacy production entries; preview was migrated too (verified via read-only `vercel env ls`: production has only canonical names + `MODEL_PRICE_PER_M_INPUT=0`, preview only `MOCK_MODE`). The deprecated-alias reading was then removed from `_env.js`/`_models.js`/dev-server and the 3 alias tests deleted — only canonical names are read now (96/96 tests). `PROVIDER_MAX_ATTEMPTS`/`PROVIDER_TIMEOUT_MS` are intentionally unset in production (defaults 3/60000 are the policy). Copy fix from live testing: the Not Scam generic fallback intro said "No straightforward scam type" (the user's earlier verbatim wording) — wrong noun for a not-scam verdict; corrected to **"No straightforward message type"**. The fallback also stacked two "general guidance below" lines (the client subline + the server `unknownNote`); the server note is now suppressed in the generic branch, leaving intro + "General guidance below." + bullets (mock hint still shown). The server `unknownNote` strings remain in the API response for honesty/logging. Not deployed.

**Doc alignment + product decisions (2026-12-06):** the user reviewed 13 code/PRD/SPEC divergences in an external session and decided each; the codebase is the as-built contract and this changelog is the decision record. SPEC.md was aligned to as-built in the same pass. Decisions (provisional where noted): (1) **Keep the second on-demand classification call** (`/api/remedy`). Target architecture: up to 3 provider calls per check — verdict on submit, scam/message type on first guidance expand, image-specific "Why" (Tier-2, not implemented). Consolidating to one call on submit is a possible future optimization, subject to monitoring/performance review; the verdict call is prioritized for cost/latency, the others are added features. (2) **Keep the static "Why is this a scam?" panel** (users engage with it less); real Tier-2 is a future feature, not a launch blocker — supersedes the earlier "enable before launch" wording. (3) **Client-only redaction stays** the accepted v1 protection; automatic PII redaction is a future nice-to-have. (4) The **current consent checkbox** ("I have read and agree to the Modus Privacy Policy") is the binding consent copy; older SPEC/PRD privacy wording is superseded. The privacy policy is still being updated by the user. Analytics resolved by user action: Vercel Web Analytics integrated 2026-11-30 (commit `6801cc3`) and disclosed in both privacy surfaces — kept. (5) **Keep the 10-image cap and redesigned invalid screen**; docs updated. The removed "sender-header bullet" was the old SPEC invalid-checklist item ("include the sender header (name/number)"), dropped when the user gave the exact 3-bullet list (2026-11-29); sender-header guidance remains in Help copy. (6) **Filipino evidence copy wins** (Sigurado / Siguro / Hindi sigurado); SPEC updated. **Feature request recorded:** display the verdict's confidence level numerically (§12.10). (7) **Feedback untouched for now**; the whole mechanism needs a rehash (deferred). (8) **Automatic Decider→MS-Dec fallback still required** — decided, not executed (user deferral). (9) **Codebase is the env contract**; PRD deployment notes corrected to canonical names. (10) Upload-limit evidence: the 2026-11-24 ten-image probe recorded status/tokens/cost/latency (`200`, 11,452 input tokens, $0.000480984, 641.7 ms — handoff §2/§6) but **not body byte size**. The effective size contract is the client's 3.9M-base64-char total budget (`fitToBudget`, tested) under Vercel's ~4.5 MB body limit; the server enforces the provider's 16 MiB-decoded/image cap; the handoff's 32 MiB body ceiling is never reached. SPEC/PRD size wording aligned to code. (11) **Camera launch, Web Share Target, PNG icons: deferred** — the current submission mechanism is enough. (12) **Redis: deferred**; the in-memory daily cap stays best-effort and the OpenRouter account-level spend limit is the real backstop (still unconfirmed). (13) **Keep the current add/redact screens**; SPEC §2 updated to as-built. Items 7, 8, 11, 12 are decided — not executed; no code changes in this pass.

### Performance & reliability review (2026-11-12)

| # | Finding | Resolution |
|---|---------|-----------|
| 1 | `fitToBudget` final fallback could return an over-budget payload (no size check after last downscale) | **Payload safety fixed; edge case remains.** Progressive downscale re-checks encoded size and throws rather than returning an over-budget payload. However, floor-scale rounding can stop early even when a nearby integer dimension pair satisfies both Jev minimum constraints (e.g. 257×307 rounds to 256×306, just under MIN_AREA). Add awkward-aspect/rounding tests and adjust the search before calling convergence complete. |
| 2 | OCR + retries could exceed the serverless `maxDuration` (per-attempt 60s timeout × 3 attempts + backoff) | **Vercel test failed (2026-11-28); backstop disabled again.** The handler budgets provider attempts and backoff under `FUNCTION_BUDGET_MS` (55s default, 2s response reserve). OCR checks its deadline before each image, but an active `worker.recognize()` is not interrupted and may overrun. A synthetic PNG with `REDACTION_BACKSTOP_ENABLED=1` returned `504` at the 60-second function limit. Harden the OCR timeout/abort path and re-test before enabling; `/api/explain` also needs its 5s minimum bounded by remaining time. |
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

**Deployment status (2026-11-28; env names updated to canonical 2026-11-29):** Vercel project `modus` is deployed at `https://modusph.vercel.app`. Production has `MODEL_SLUG=perplexity/pplx-decider-v1.3:free`, a server-only `OPENROUTER_API_KEY`, `MOCK_MODE=0`, `MODEL_PRICE_PER_M_INPUT=0`, and `REDACTION_BACKSTOP_ENABLED=0` (formerly `JEV_MODEL` / `MOCK_JEV` / `JEV_PRICE_PER_M_INPUT`; legacy aliases removed from code and envs 2026-11-29). The public alias and updated privacy page both return `200`. The first real check returned `502 upstream_busy` because OpenRouter rejected the original key; after the user replaced the key in both `.env` and Vercel, they confirmed that the live app works and API calls are routed correctly. A sanitized response payload was not captured for an independent field audit. The model catalog confirms Decider:free is live, free, and image-capable. The user accepted client-side-only redaction after the backstop's `504` failure. Automatic GitHub connection failed, so deployments are currently CLI-driven.

| # | Finding | Status / next step |
|---|---------|--------------------|
| 1 | Deployment instructions say to set the same variables as `.env.example`, whose defaults are `MOCK_MODE=1`, Tier-2 disabled, and the redaction backstop disabled. The server also defaults to mock mode when `MOCK_MODE` is absent. | **Configured and user-verified (2026-11-28).** Production has a server-only `OPENROUTER_API_KEY`, `MOCK_MODE=0`, and `MODEL_SLUG=perplexity/pplx-decider-v1.3:free`. After replacing the rejected original key in both `.env` and Vercel, the user confirmed that the live app works and routes API calls correctly. Tier-2 remains disabled; the static panel is kept by decision 2026-12-06. |
| 2 | Daily cost accounting falls back to process-local memory when Redis credentials are absent; it is best-effort, not a shared cap in serverless. | **Operational risk; accepted for low-traffic v1.** Configure an OpenRouter account-level spending limit; configure both Upstash variables only if shared app-side accounting is required. |
| 3 | README says Tesseract redaction is local-only and does not run in Vercel, while performance review lists a Vercel test with `REDACTION_BACKSTOP_ENABLED=1` as a pre-production gate. | **Tested and resolved by accepted risk (2026-11-28).** A synthetic PNG with the backstop enabled hit the 60-second function limit (`504`). The backstop remains disabled; the user explicitly accepted client-side-only redaction, and both privacy surfaces now state that users must cover sensitive fields themselves. |
| 4 | No production monitoring/alerting or operational response procedure is documented for upstream failures, ambiguous billing, cost-cap errors, or Redis failures. | **Non-blocking for deck; define before public launch.** Specify where to inspect function logs and provider spend, who responds, and how to disable live calls quickly. |

**Triage outcome (2026-11-12):** no code changes required — typecheck, 55/55 tests, build, and Redis fail-closed behavior all verified. The README wording in finding 3 was fixed; remaining items were deployment-time configuration or launch decisions.

**Deployment outcome (2026-11-28):** Vercel deployment completed at `https://modusph.vercel.app`; the public alias and updated privacy page were verified. Production has the server-only key, Decider:free, `MOCK_MODE=0` (then `MOCK_JEV=0`), zero token-fallback price, and the backstop disabled. The user accepted client-side-only redaction. The first live check returned `502` because the original key was rejected; after the user replaced the key in both `.env` and Vercel, they confirmed that the app works and API calls are routed correctly. A sanitized response payload and the OpenRouter account-level spending limit remain to be confirmed. Tier-2 scope and monitoring remain launch decisions.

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
- No Tier-2 explanation call during the initial check. The current UI exposes an on-demand explanation control for scam verdicts serving a static panel (kept by decision 2026-12-06); the real Tier-2 call is future scope.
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

**Current flow (web-first PWA):** user opens web app → accepts the consent checkbox → adds 1–10 screenshots (file picker, paste, or drag/drop) → manually draws redaction boxes, which are burned into the image in the browser → image preprocessing → decision-model verdict (Decider:free in Production) → result screen. No signup or account. The privacy statement must clearly explain that screenshots are sent to OpenRouter; the current in-app notice names the provider. There is no wired camera-launch control or Android Web Share Target in the current app. A camera input element exists but is not reachable through a visible control.

**Planned integration:** investigate and verify camera capture and Android Web Share Target before an Android launch; neither is currently wired. Web Share Target is unsupported on iOS Safari ([WebKit #194593](https://bugs.webkit.org/show_bug.cgi?id=194593)), so upload remains the universal fallback. The app is deployed at `https://modusph.vercel.app` (2026-11-28). The optional server-side redaction backstop was tested there, hit the 60-second function limit (`504`), and is disabled; client-side-only redaction is accepted for v1 (see §9).

**Multi-screenshot input:**
- Accept **1–10 screenshots** per check (limit decided 2026-11-24; implemented 2026-11-29). One screenshot often cuts off a mobile thread; multi-input is a first-class path, not an edge case. API support through ten was verified on 2026-11-24 (`200`, parsed probabilities, $0.000480984, 641.7 ms); the UI cap can now be raised independently of the API feasibility gate.
- **Order = chronological, user-controlled.** Default to selection order; the current UI uses numbered badges and move-earlier/move-later buttons (not drag-to-reorder). No auto-sorting — timestamps are frequently cropped out.
- Guidance (Help screen): "Include the sender's name or phone number at the top, and as much of the thread as you can." The add screen itself shows a tap/paste/drop prompt.
- Limit rationale: Jev input cost scales linearly (**measured: 5 images $0.000249648; 10 images $0.000480984**), plus latency and mobile UI simplicity. Revisit the limit using real-corpus Invalid-rate and ordering-quality data; API feasibility is no longer the blocker.
- `Invalid` / low-confidence verdicts never dead-end: an expanded-by-default "To get better results" guidance accordion plus a gallery **plus tile** that returns to the add screen with existing images kept (2026-11-29 redesign).

**Result screen contains:**
1. **Verdict:** `Scam` / `Not Scam` / `Invalid` (insufficient evidence — blurry, cropped, no message content).
2. **Evidence state:** the current UI shows qualitative Filipino evidence text and does not display a numeric probability. "Sigurado" is understood by native Filipino speakers as highly confident; use it for the high-evidence state, not as a guarantee of correctness. Never present Jev's API `confidence` field as scam probability. Invalid results require more context.
3. **What to do now:** static per-verdict templates (v1.0), including *verify via another channel* (call the official number, check with the original sender) — the follow-up action isthisspam's quiz lacks.
4. **"Why is this a scam?"** shows a static guidance panel (shipped; kept by decision 2026-12-06 — users engage with it less). The real on-demand Tier-2 LLM call (2–4 red-flag bullets + `scam_type`, free, no registration) is a future feature; model/language validation gates that feature, not the current launch.
5. **Invalid/low-evidence follow-up:** the current Invalid path shows the expanded guidance accordion (three exact bullets: add more screenshots, include earlier messages, re-take blurry/cropped shots) and the gallery plus tile, keeping existing images. Asking for sender/platform context is not implemented and remains a possible future improvement.
6. **CTAs:** the icon action bar (Share / Report / Privacy / Helpful?) renders on **all** verdicts including Invalid (2026-11-29). Helpful? is a one-way heart (positive-only feedback; mechanism rehash deferred). Reporting shows static contact details.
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

- **Status:** Not part of the shipped F1 app. A **local-only demo entry** exists at `game.html` (separate from `index.html`); production F2 remains post-F1 validation scope.
- **v0 demo (2026-12-05, implemented locally):** [`GAME_PLAN.md`](GAME_PLAN.md) — name → 5 random items from local `data/` → horizontal screenshots → Legit/Scam in the button nav → feedback → score. The answer key is a generated local artifact (`data/answers.json`, not committed); all 65 current items are scams per user statement, unverified, and the demo is labelled as such. Where it differs from this section, GAME_PLAN.md wins for v0; cloud migration of the corpus is required for production.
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
  file picker / paste / drag-drop (1–10 as built, user-ordered)
  → manual client-side redaction boxes (burned into image pixels)
  → image preprocessing (verified API constraints):
      webp/HEIC → PNG/JPEG only · EXIF rotate-then-strip (API does NOT apply EXIF)
      clamp sides to 256–1,568 px · total pixels 78,400–2,458,624
      client total budget 3.9M base64 chars (fitToBudget, under Vercel's ~4.5 MB
      body limit) · server rejects >16 MiB decoded/image (provider cap; the
      handoff's 32 MiB body ceiling is never reached) · base64 data-URL encode
  → POST to backend — client NEVER calls OpenRouter directly (key is server-side only)
[Backend — stateless]
  → optional server OCR redaction backstop (off; Vercel test failed 504, client-only accepted)
  → build ordered `state` array: images only, chronological
      (D5: no scenario_context text in Tier-1 — the model judges what the user sees)
  → POST https://openrouter.ai/api/alpha/decisions
      (do NOT use /api/v1/systemone — different envelope, 404s)
      model via MODEL_ARM keyword or MODEL_SLUG (code default typesafe/jev-1.14,
      dated snapshot); Production: pplx-decider-v1.3:free;
      decided 2026-11-28: Decider default + MS-Dec fallback (§7.2)
      — fallback still required, decided-not-executed (2026-12-06); never ship an unpinned alias
      questions.verdict: choice {scam, not_scam, invalid} + per-label criteria
  → strict parse (never silently repair): only type+choice required;
      probabilities/confidence optional → handle both branches;
      refusal OR invalid-choice → invalid (two paths, same handling);
      malformed → error + retry, never invent a verdict
  → abstention: top probability < 0.5 → invalid → expanded guidance + gallery plus tile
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

**OCR for classification:** not needed — Jev accepts images natively and multi-image is verified live. Tesseract is not used for classification. The optional Tesseract server redaction backstop was tested on Vercel on 2026-11-28 and hit the 60-second function limit (`504`) on a synthetic PNG, so it is disabled again. Manual client redaction is the active layer; this remains a release concern because it cannot ensure users covered every sensitive field.

**Jev vs LLM-based classification: validated at contract level, not yet at accuracy level.** Stage 0 verified endpoint, schema, image handling through 10 images, probabilities, cost, and latency; Stage 1 proved the pipeline on a synthetic scaffold. **Tagalog/Taglish accuracy and real-corpus precision remain unverified** (handoff §8) — this is still the go/no-go gate for launch. The hybrid stands with one change: Tier-2 is now on-demand via the "Why?" button, not automatic.

### 7.1 Eval-First Model Study (P0 — separate repo)

**Decision: finish the study before public launch.** The F1 prototype already exists; the study gates claims and public release, not prototype development. The riskiest assumption remains decision-model performance on common PH scams. The study lives in a **separate sibling repo** (research lifecycle, sensitive corpus with its own consent/redaction pipeline, plugs into the existing PH-language LLM benchmarking initiative). This repo stays product-only.

**Status (2026-11-24, per `JEV_INTEGRATION_HANDOFF.md`):** Stage 0 passed, including the ten-image probe ($0.000480984, 641.7 ms, `200`, parsed probabilities); Stage 1 (synthetic scaffold) passed — pipeline proven, classifier accuracy not. Stage 2 on a real PH corpus (this section's design) is pending and remains the launch gate.

**Status (2026-11-28):** partial benchmark results landed in the sibling repos — pasya BATAYAN recreation (decision models lead macro F1; MS-Dec 81.46 MEAN, third of eight, unseparated from Decider; Decider leads cost) and pasya-scam ScamBench Original FINAL (§7.2). The classification schema was adopted in `modus_decisions_gate/CLASSIFICATION_HANDOVER.md` (11 types + `other`, R1–R14 flags, classifications only — no evidence quotes this version). The corpus table below is **superseded** by that handover §3 (crosswalk in its §5); targets computed against it are being re-derived.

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

### 7.2 Model selection (decided 2026-11-28 — provisional)

**Decision:** deploy with **`perplexity/pplx-decider-v1.3:free`** (Decider:free) as the
default Tier-1 model and **`microsoft/microsoft-decision-1.1`** (MS-Dec; pinned snapshot
`-20261117`) as fallback. Jev stays as an eval arm / alternative. **Provisional:** adjust
when the pending results (Rewritten split, scam-type task, full cost/latency, real PH
corpus) say otherwise. The code default is still Jev (`MODEL_SLUG`, formerly `JEV_MODEL`);
Production selects Decider:free via env. The fallback is new code (§11) — still required,
deferred by the user 2026-12-06 (decided, not executed).

**Evidence (verified from sibling-repo run files, 2026-11-28):**

- *pasya BATAYAN recreation* (`pasya/runs/FINDINGS.md` F39): decision models lead macro
  F1; MS-Dec MEAN 81.46 [79.61, 83.02], third of eight, unseparated from Decider above;
  Decider leads cost. Impression: Decider-first with an alternate on low confidence.
- *pasya-scam ScamBench Original FINAL* (`pasya-scam/runs/FINDINGS.md` S18; English text,
  n=3,670, first_draw, paired 95% CI): **Luna-Dec F1 97.98 significantly beats all seven
  other arms**; control GPT-4o-mini 96.77; MS-Dec 96.62 and Jev 96.62 tie the control;
  **Decider (v1.2) 95.92 is significantly below the control** — P 99.94 / R 92.21
  (misses scams rather than false-alarms; employment recall 84.1 is its weakest cell).
  Original metered cost: Decider $0.03777 / 3,670 items (cheapest), MS-Dec $0.07444.

**Rationale recorded:** free tier ($0/check) + the highest precision of any arm — false
accusations are the costlier error (§10) — with the fallback covering misses, low
confidence, and errors. The tension is explicit: Decider is the *weakest* arm on scam F1
so far, so the fallback may carry real load; the choice is cost/precision-driven, not
F1-driven, and revisitable.

**Caveats and constraints (all material):**

1. **Version gap:** ScamBench measured Decider **v1.2**; the deploy default is
   **v1.3:free**. The free slug is capability-verified on the decisions surface
   (`pasya/runs/probe-pplx13`: `200`, snapshot `pplx-decider-v1.3-20261112`,
   probabilities + confidence returned) but its **scam accuracy is unmeasured**.
2. **Modality gap:** ScamBench is English text, not Taglish screenshots. The real-corpus
   launch gate (§7.1) is unchanged.
3. **Pending results:** Rewritten loops finished but 2,749 transport-gap resumes are
   unfilled (S19 blocker — do not score gaps as zero); scam-type full runs and complete
   cost/latency observations pending.
4. **Free-tier rate limits unknown.** v1.2 429'd on the 45th of 150 back-to-back requests
   (measured 2026-11-11, per-provider). Quota exhaustion must route to the fallback or
   fail gracefully; probe limits before public launch.
5. **MS-Dec quirk:** Azure's validator rejects empty criteria values — the app must send
   criteria prose (it already does).
6. **Fallback trigger design:** must use numeric confidence / error / refusal, **not** the
   certainty flag (constant on Decider in pasya toxicity). Threshold fit on dev scam data,
   never post-hoc; Decider's confidence was anti-correlated with catching toxic content,
   so validate orientation on scams. Adding questions shifts probabilities (measured
   |Δ| ≤ 0.10) — any contract extension needs the verdict-regression A/B
   (`CLASSIFICATION_HANDOVER.md` §6).

## 8. Cost Model (rough, verify before committing)

| Component | Cost/check | Notes |
|---|---|---|
| Jev verdict (Tier-1) | **measured:** `input_tokens ≈ 440 + 1101×n_images` × $0.042/M, output free | 1 img $6.5e-5 · 2 img $1.11e-4 · **5 img $2.5e-4** |
| Explanation LLM (Tier-2) | ~$0.0005–0.002, **only on "Why?" expand** | most checks never expand |
| Infra (stateless API + storage) | negligible at MVP scale | serverless fits |
| **Typical check (no expand)** | **~$0.0001** | **10k checks/day ≈ $1–3/day; 100k/month ≈ $30–100** |

Latency (measured, 79-item study run): Tier-1 p50 ≈ 618 ms, p95 ≈ 792 ms. Budget <5s is **end-to-end including preprocessing and any Tier-2 call** — measure the full path, not Tier-1 alone. Note: every image request runs TypeSafe long-context mode (slower than text-only).

Conclusion: running this free is plausible — confirmed by measured costs, not brochure math. Competitor paywalls are upsell strategy, not cost necessity. Stage 0 smoke test already done per cost-gating practice ($0.0108 / 79-item run).

**Update (2026-11-28, §7.2 decision):** the decided default Decider:free is **$0/check** (free tier); the MS-Dec fallback measured ≈$2.0e-5 per text item on ScamBench ($0.07444 / 3,670). Free-tier quota exhaustion can force paid fallback, so "free" is best-effort, not guaranteed — the OpenRouter account-level spend limit remains the real backstop (the in-memory daily cap is per-instance, best-effort). Jev row above retained for the alternative arm.

## 9. Privacy & Legal Requirements

- **RA 10173 (Data Privacy Act):** provider-transmission consent is required before images are sent to OpenRouter. A privacy policy, data minimization, retention limits, and NPC registration assessment if volume grows remain requirements.
- **As-built redaction:** user-drawn boxes are burned into the image in the browser. The app is deployed to Vercel in live mode (`MOCK_MODE=0`). Server OCR redaction was tested there on 2026-11-28: a synthetic PNG with the backstop enabled returned `504` at the 60-second function limit, so it is disabled again. Client-side-only redaction was explicitly accepted by the user (2026-11-28, re-confirmed 2026-12-06); the flow does not claim all PII is removed before OpenRouter transmission. Automatic PII redaction is a future nice-to-have. If optional redaction tooling is enabled but unavailable, the API warns and offers an acknowledgement flow rather than silently proceeding.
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
- **P1 — Release readiness:** Stage 0 (live contract + smoke) **passed**; Stage 1 (synthetic scaffold, ~120 items / 79-item locked run) **passed — pipeline proven, classifier not**. **Stage 2 / real-corpus Taglish accuracy remains pending and is a public-launch go/no-go** (handoff §8). **Vercel deployment completed (2026-11-28):** `https://modusph.vercel.app`, Decider:free configured, server-only key loaded, `MOCK_MODE=0`, 96/96 tests + typecheck + build passing. The backstop test failed (`504`); the user accepted client-side-only redaction and the privacy copy was corrected. The first live check returned `502` because OpenRouter rejected the original key; the user replaced it and verified live checks work. Env names migrated to canonical and legacy aliases removed (2026-11-29). **Next:** confirm an OpenRouter account spend limit; model-fallback wiring (Decider:free → MS-Dec on low confidence / error / refusal) remains required but is deferred (decided, not executed, 2026-12-06); the classification contract extension stays behind gate-repo probes and re-benchmark. Tier-2 (future feature), monitoring, and the real-corpus accuracy gate remain public-launch items.
- **P2 — F1 launch:** after release gates, ship the web-first checker with accurate privacy disclosures, validated verdict language, and reliable explanation availability.
- **P3 — F2 and education:** F2 and the consented corpus remain intended future product scope, not part of the current F1 checker. Define timing, author its corpus/context, and establish safe, consented sourcing before building.
- **Android launch readiness:** before an Android launch, investigate and verify camera capture and Android share-target integration; these are not currently wired and are not assumed to be needed for the current web-first F1 scope.
- **P4 — Flywheel and deferred features:** only after privacy/legal design and validation, consider consented corpus storage, game-as-labeling, model training, accounts, aggregate number reporting, RPG game, and native Android.

## 12. Open Questions

**Resolved:** platform = **web-first PWA** (native Android deferred); hosting = **Vercel**, deployed 2026-11-28 at `https://modusph.vercel.app` with live Decider:free calls user-verified after the credentials were replaced; redaction = **client-side-only accepted by the user**, server OCR backstop disabled after its Vercel `504`; Jev multi-image = **native, verified live** (one ordering eyeball check remains); abstention threshold = **0.5 on top probability**; Tier-2 = **static "Why?" panel kept** (2026-12-06); the real on-demand call is a future feature, free and without registration when built; OCR is not used for classification; name = **modus**; analytics = **Vercel Web Analytics kept**, user-integrated 2026-11-30 and disclosed in both privacy surfaces; camera launch, Android share target, and PNG icons = **deferred** (2026-12-06) — the current submission mechanism is enough; Redis = **deferred** (2026-12-06), in-memory cap best-effort with the OpenRouter account spend limit as the real backstop.

**Open — decisions required:**
1. **Live response audit and spend backstop:** the user confirmed that live Decider calls work after replacing the rejected original key in `.env` and Vercel. Confirm the returned `model`, `mock:false`, verdict, `cost_usd`, and latency from a sanitized response, and configure an OpenRouter account-level spending limit; the in-memory daily cap is not a hard backstop.
2. **Tier-2 model choice and validation** — pending PH-language benchmark; choose and enable a launch-ready model, then validate explanation quality and latency.
3. **F2 timing and corpus authoring:** F2 remains intended future scope. Decide when to build it and, if approved, who writes its initial items and whether 100 items is the launch bar.
4. **Data retention specifics:** how long redacted images persist without corpus consent; deletion/self-service removal flow.
5. 1326 hotline / PNP ACG partnership or official referral link feasibility.
6. **Keyboard-accessible redaction:** add a non-pointer method to select and adjust redaction regions, then verify the complete flow with keyboard-only use and assistive technology.
7. **Fallback trigger and threshold (§7.2):** numeric-confidence gate vs. error/refusal-only; fit on dev scam data; validate confidence orientation on scams before trusting it.
8. **Free-tier viability:** probe Decider:free rate limits / daily quota on the decisions surface; decide behavior on quota exhaustion (fallback vs. graceful failure).
9. **Pending benchmark results:** ScamBench Rewritten resumes (2,749 gaps), scam-type full runs, cost/latency — may revise the §7.2 model decision. Dataset licence decisions (ScamBench CC BY-NC, bwandowando CC BY-NC-SA, Fraud-R1 research-only gate) before any corpus use.
10. **Confidence display (feature request 2026-12-06):** show the verdict's confidence level to the user (e.g. the top probability or a calibrated numeric band) alongside the qualitative Filipino evidence text. Never display the API's `confidence` field (distribution concentration, not a scam probability). Decide representation + per-arm calibration before building.
11. **Feedback mechanism rehash (deferred 2026-12-06):** the one-way Helpful? heart is wired but not durable (Redis deferred → per-instance memory, no readout view). Revisit the whole mechanism — signals, durability, retention, readout — before relying on it.
12. **Call-count consolidation review (possible future optimization):** monitor latency/cost of the up-to-3-call architecture (verdict + on-demand type + future Tier-2); consolidating to one call on submit is only on the table after that review, and any contract extension needs the verdict-regression A/B (`CLASSIFICATION_HANDOVER.md` §6).

## 13. References

- `SPEC.md` (this repo) — v1.0 implementation spec: screens, API contracts, preprocessing, two-layer redaction, privacy constraints, test plan
- `JEV_INTEGRATION_HANDOFF.md` (this repo) — verified API contract, image constraints, response parsing, cost/latency measurements, error handling
- Parent eval study repo: `modus_decisions_gate` (Stage 0/1 code: `evalgate/jev.py`, `contract.py`, `runlog.py`, `harness.py`; adopted classification schema: `CLASSIFICATION_HANDOVER.md`)
- Benchmark evidence: `pasya/runs/FINDINGS.md` (BATAYAN recreation, F39 MS-Dec), `pasya-scam/runs/FINDINGS.md` (ScamBench S18 Original FINAL, S19 Rewritten blocker), `pasya-scam/handover-scambench.md` (port plan)
- isthisspam.org + [Android app](https://play.google.com/store/apps/details?id=org.isthisspam.app)
- [Aura Spot the Scam](https://www.aura.com/resources/spot-the-scam)
- Trend Micro ScamCheck (Google Play)
- [Be Scam Ready (Google)](https://bescamready.withgoogle.com/intl/fil_ph/game)
- [Jev / System One — OpenRouter blog](https://openrouter.ai/blog/insights/what-is-jev/)
- [Google Messages Scam Detection](https://blog.google/security/new-ai-powered-scam-detection-features/)
- [DICT / 1326 National Anti-Scam Hotline](https://dict.gov.ph/news-and-updates/22749)
