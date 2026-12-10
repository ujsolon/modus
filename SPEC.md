# modus — Initial App Version Spec (v1.0: F1 Screenshot Scam Check, PWA)

**Status:** Aligned with the as-built F1 app (2026-12-06); where this spec and the code disagree, the code is the contract and the PRD changelog is the decision record.
**Date:** 2026-11-11 (original); aligned 2026-12-06
**Sources of truth:** `PRD.md` v0.3 (product), `JEV_INTEGRATION_HANDOFF.md` (verified API contract — §refs below point at it)
**Scope:** F1 classifier only. F2 has a **local-only demo entry** (`game.html`, not part of the production app); accounts, corpus storage, Tier-2 auto-invocation, native apps = **out of scope** (separate specs).

---

## 1. Architecture overview

```
[Browser — PWA]
  S1 Add (1–10 images, reorder)
  S2 Redaction preview (manual black boxes, burnt in client-side — the only layer in v1)
  → client preprocessing (format/EXIF/size — §5)
  → POST /api/check  (JSON, base64 images + consent flags)
[Vercel serverless function — Node.js, stateless]
  → optional server redaction backstop (OFF in v1 — §6.2; client-only accepted)
  → build Decisions request (images-only, ordered — handoff §2)
  → POST https://openrouter.ai/api/alpha/decisions  (handoff §1)
  → strict parse + abstention + error policy (handoff §4, §5, §7)
  → response: verdict + probabilities + static next steps
[Browser]
  S4 Result → "What to do now" / "What is this then" first expand → POST /api/remedy
             (on-demand scam-type / message-type classification, cached per check)
           → "Why is this a scam?" → static panel (Tier-2 /api/explain gated OFF — §11)
```

**Stack decisions:**
- **Frontend:** static PWA served by Vercel. Implementation-free choice: Vite + vanilla TS or Preact — behavior is spec'd here, framework is not. Canvas API for all image work.
- **Backend:** Vercel serverless functions in **Node.js** (not Python): the redaction backstop needs tesseract.js (WASM, Node-native); pytesseract requires system binaries that don't fit serverless. Port the *behaviors* of `evalgate/jev.py`, `contract.py`, `runlog.py` (study repo) to TS — the contract is small: request builder, strict parser, retry/backoff, abstention, cost logging.
- **Keys:** `OPENROUTER_API_KEY` in Vercel env (server-only, never exposed to client — handoff §1). Client calls only our functions.
- **Persistence (v1, as built):** no image storage, ever (§9). Request log + cost counters + feedback live in **per-instance memory** (bounded 1000 rows) — Redis (Upstash) is supported in code but **deferred** (decision 2026-12-06), so the daily cost cap is best-effort per instance and the **OpenRouter account-level spend limit is the real backstop** (still to be confirmed). Durable shared accounting needs the Upstash env vars set.

## 2. Screens & flows

Single-page app, one screen at a time, per PRD §6 wireframes.

### S1 — Add (as built)
- Consent card first: checkbox *"I have read and agree to the Modus Privacy Policy"* (persisted in localStorage; unchecking clears it). This copy is binding (decision 2026-12-06).
- Empty state: drop-zone prompt *"Add a screenshot — Tap below, paste, or drop an image of the conversation."* With images: numbered photo cards (badge = send-order) with ←/→ move buttons and ✕ remove per card.
- Fixed footer: **[Back] [+ Add] [Proceed]** (Proceed disabled until ≥1 image and consent).
- Add sources: file picker (`accept="image/*"`, multiple), clipboard paste, drag/drop. A camera `capture` input exists but is **not wired to a visible control**; Web Share Target is **deferred** (decision 2026-12-06 — current submission mechanism is enough).
- Order = chronological conversation order, user-controlled; no auto-sort.
- Limits: max **10** images. Per-image client checks (§5) run on add; violations show inline fix/reject messages (handoff §3 table).
- Sender-header guidance lives in the Help screen: *"Include the sender's name or phone number at the top, and as much of the thread as you can."*

### S2 — Redaction preview (as built)
- Images shown as a **stacked scrollable list** (not a pager), each with an overlay canvas; one finger drags to draw solid black boxes; **two fingers on an image scroll** the active container. Per-image **Clear** chip; direction line: *"Drag to redact; use two fingers on an image to scroll."*
- Fixed footer: **[Back] [Undo] [Submit]** — global Undo (disabled when no boxes remain).
- Client-side-only redaction is the accepted v1 protection (decision 2026-11-28, re-confirmed 2026-12-06): no promise of server auto-blanking in any screen copy. Automatic PII redaction is a future nice-to-have.
- On Submit: boxes are **burnt into the pixels** client-side (flatten to canvas), then preprocessing (§5), then upload. Box coordinates are never sent — the server receives already-boxed images.

### S3 — Processing
- Progress states: "Redacting numbers…" → "Analyzing…" → result. Client-side spinner with elapsed time; no fake stage precision.
- Budget: p95 end-to-end < 5s target (PRD §10); show a "taking longer than usual" note at 8s, cancel button always available.

### S4 — Result (as built)
Layout order:
1. **Verdict banner:** `SCAM` (red) / `NOT SCAM` (green) / `INVALID` (amber).
2. **Evidence line** (Filipino, from top probability — §7.2 bands): *Sigurado.* / *Siguro.* / *Hindi sigurado — kailangan ng karagdagang konteksto.* Never display the API's `confidence` field (handoff §4 — distribution concentration, not a scam probability). Numeric confidence display is a recorded feature request (PRD §12.10), not built.
3. **Guidance accordion** — header "What to do now" (scam) / "What is this then" (not_scam) / "What to do now" (invalid, expanded by default). First expand on scam/not_scam runs `POST /api/remedy` (on-demand classification, cached per check — §3.1); invalid only toggles static guidance. Bulleted steps, all wording server-side.
4. **"Why is this a scam?"** accordion (scam verdict only) → static guidance panel (`/api/explain`, Tier-2 gated OFF — §11). Kept by decision 2026-12-06; real Tier-2 is a future feature.
5. **Not-scam limitation line:** *"No obvious threat indicators found. Not a guarantee of safety."* (16px instruction typography, amber) — never "this is safe".
6. **Submitted-screenshots gallery:** 72px thumbnails (flex-wrap) opening a full-size viewer (Prev/Next, Back / Edit redactions), plus a dashed **plus tile on all verdicts** returning to S1 with items kept.
7. **Action bar (all verdicts, incl. invalid):** Share (text summary + site URL, never images) / Report (static channels: 1326 hotline, PNP ACG, NBI) / Privacy / **Helpful?** — a one-way heart posting `helpful: true` to `/api/feedback` (mechanism rehash deferred).
8. **Disclaimer (always visible):** *"modus uses AI and may make mistakes. Verify before acting."*

### S4-invalid — Invalid (as built)
- Top probability < 0.5, OR verdict `invalid`, OR refusal (all collapse to this state — handoff §5).
- Guidance accordion **expanded by default** (the one exception to collapsed-by-default): intro *"To get better results"* + exactly three bullets (`NEXT_STEPS.invalid`, test-locked): add more screenshots of the full conversation; include earlier messages; re-take blurry or cropped screenshots. The old sender-header bullet was removed per the user's exact list (2026-11-29).
- Gallery plus tile returns to S1 **with existing images kept**; action bar renders as on other verdicts. Never a dead end (PRD F1.5).

## 3. API — `POST /api/check`

**Request:**
```json
{
  "images": ["data:image/png;base64,..."],   // 1–10, chronological, boxes already burnt in
  "consent": { "provider_transmission": true } // required true; false → 400 (no analysis possible)
}
```

**Response 200:**
```json
{
  "request_id": "uuid",
  "verdict": "scam | not_scam | invalid",
  "top_probability": 0.82,
  "probabilities": { "scam": 0.82, "not_scam": 0.12, "invalid": 0.06 },  // null if API omitted (handoff §4: optional)
  "evidence_state": "high | moderate | limited",
  "next_steps": ["...static template lines..."],
  "cost_usd": 0.000065,          // measured, from usage.cost — logged per request
  "model": "typesafe/jev-1.14-<snapshot>"   // recorded for the release manifest (handoff §1)
}
```

**Errors:**
| HTTP | When | Client behavior |
|---|---|---|
| 400 | bad payload, 0/>10 images, consent false, base64 malformed | fix-and-retry message |
| 413-equivalent (platform) | Vercel rejects bodies > ~4.5 MB before the handler runs; the client's 3.9M-base64-char total budget (§5) prevents this | "remove an image or re-shoot" |
| 422 | image > 16 MiB decoded (provider cap, enforced server-side) or upstream `400/413` = image violates constraints (handoff §3/§7) | show specific fix (format/size), **no auto-retry** |
| 422 + `code: "redaction_unavailable"` | backstop OCR failed/timed out (§6.2) | **warn, don't block:** "Auto number-blanking unavailable — please double-check your boxes" → [Submit anyway] re-posts with `redaction_ack: true` |
| 500 + `code: "config_error"` | unknown `MODEL_ARM` keyword or a chat arm (`luna-text`/`qwen`/`control`) | loud failure, never a silent fallback — fix env config |
| 502 | upstream 5xx/529 exhausted retries | "service busy — try again" |
| 504 + `code: "billing_ambiguous"` | function/upstream timeout (handoff §7) | "we couldn't confirm the result — you may re-check"; increments ambiguous-billing counter |

Malformed `answers` from Jev → logged, surfaced as 502-class "try again" — **never invent a verdict** (handoff §4).

### 3.1 `POST /api/remedy` — on-demand classification (as built)

- Same preprocessed images + consent as `/api/check`; branched on verdict: **scam** → 13-label `scam_type` choice question (`api/_remedy.js`, PROVISIONAL taxonomy from `modus_decisions_gate/CLASSIFICATION_HANDOVER.md` §3); **not_scam** → 8-label `message_type` choice question (`api/_classify.js`, PROVISIONAL, authored in-app, no gate source yet). Invalid verdicts never call it.
- A **separate Decisions choice call** (handover §6 fallback b) — the frozen verdict contract (`api/_criteria.js`) is never touched. Response: type slug + display label + versioned `next_steps` (`REMEDY_STEPS` / `MESSAGE_STEPS`, all wording server-side) + honesty note. Refusal / abstention (top prob < 0.5) / contract violation → generic steps + note; the client shows "No straightforward message type" for the not_scam generic branch.
- Triggered on **first expand only**, cached per check client-side. Same `MODEL_ARM`/`MODEL_SLUG`, cost cap, and retry policy as `/api/check`. Mock mode: `MOCK_SCAM_TYPE` / `MOCK_MESSAGE_TYPE`, with a visible "Mock classification" note.
- **Call plan (decision 2026-12-06):** up to 3 provider calls per check — verdict on submit, type on first guidance expand, image-specific "Why" (Tier-2, future). Consolidating to one call on submit is a possible future optimization, subject to monitoring/performance review and the verdict-regression A/B (PRD §12.12).

## 4. Backend — Decisions call (ported from `evalgate/`, not re-derived)

1. **Route/model:** `POST https://openrouter.ai/api/alpha/decisions`, model selected via env `MODEL_ARM` keyword (table in `api/_models.js`; Production `decider` = `perplexity/pplx-decider-v1.3:free`) or the `MODEL_SLUG` escape hatch (default `typesafe/jev-1.14`, dated snapshot; never `jev-latest` in prod — handoff §1). Do not use `/api/v1/systemone` (404s).
2. **Request build:** `state` = ordered array of `image_url` data-URL parts, images only — **no scenario text** (D5, handoff §2). `questions.verdict` = choice with `criteria` for `scam | not_scam | invalid`. **Reuse the exact frozen criteria strings from `evalgate/contract.py`** — verdicts are conditioned on that wording; reword only via a recorded re-benchmark.
3. **Strict parse (handoff §4):** only `type` + `choice` required; `probabilities`/`confidence` optional → both branches handled; `type:"refusal"` → `invalid`; invalid-choice and refusal collapse identically; log `usage.cost` verbatim.
4. **Abstention:** top probability < `ABSTENTION_THRESHOLD` (env, default **0.5**) → `invalid`/limited-evidence path. Threshold tunable on dev, frozen + recorded per release (handoff §5).
5. **Retries (handoff §7):** transient set {429, 500, 502, 503, 504, 529} → exponential backoff, **max 3 attempts** (`PROVIDER_MAX_ATTEMPTS`, default 3 = 1 + 2 retries), honor `Retry-After`, per-attempt timeout bounded by the remaining function budget. {400, 413} and {401, 403, 404} → never retry. Timeouts = `billing_ambiguous`, counted, not silently retried beyond the cap (no idempotency key exists — retries can double-bill).
6. **Cost guards:** per-request `usage.cost` logged with request_id; **daily spend counter** with env `DAILY_COST_CAP_USD` → at cap, `/api/check` returns 503 "daily limit reached". As built the counter is per-instance memory (Redis deferred — §1); best-effort, with the OpenRouter account-level spend limit as the real backstop.

## 5. Client preprocessing (before upload)

Per handoff §3 constraints — enforce client-side, in this order:
1. **Decode** via `createImageBitmap`/canvas (handles EXIF orientation automatically in modern browsers; re-encode **strips EXIF** — satisfies rotate-then-strip).
2. **Format:** re-encode to **PNG first** (text screenshots stay crisp); if the projected total exceeds the body budget, compression ladder: PNG→JPEG q0.85 → q0.75 → downscale (`fitToBudget`). *(P1 task: A/B JPEG-vs-PNG verdict accuracy on 20 real screenshots — if JPEG doesn't degrade accuracy, default to it for size.)*
3. **HEIC/webp:** decoded-and-re-encoded like any input (iOS HEIC decodes natively in Safari; Android webp in Chrome). Output is always PNG/JPEG.
4. **Size clamp:** longest side ≤ **1,568 px**, shortest side ≥ **256 px** (reject undersized crops at add-time with "image too small — include more of the thread"), total pixels within 78,400–2,458,624 per image.
5. **Body budget (as built):** sum of base64 payloads ≤ **3.9M chars** (`BODY_BUDGET_CHARS`, ~2.9 MB decoded — headroom under Vercel's ~4.5 MB request-body limit), enforced by `fitToBudget` **regardless of image count** (10 images compress to fit); if the floor constraints can't be met within budget it throws rather than sending an over-budget payload. The provider's own ceilings (16 MiB decoded/image, 32 MiB body — handoff §3) are far above this; the server still rejects >16 MiB decoded per image. The 2026-11-24 ten-image probe verified acceptance (200, 11,452 input tokens, $0.000480984, 641.7 ms) but did not record body byte size.

## 6. Redaction — Layer 1 active, Layer 2 off in v1 (client-only accepted 2026-11-28, re-confirmed 2026-12-06)

### 6.1 Layer 1 — client manual boxes (primary)
S2 flow above. User judgement is the quality guarantee for names/faces/addresses — no automated tool handles Filipino names in chat headers reliably, and the user knows their own PII. Burnt into pixels pre-upload; raw pixels with user boxes applied are the *only* version that leaves the device.

### 6.2 Layer 2 — server digit-pattern backstop (built, DISABLED in v1)
**Status:** `REDACTION_BACKSTOP_ENABLED=0` everywhere. A synthetic PNG with the backstop enabled hit the 60-second Vercel function limit (`504`, 2026-11-28); the user accepted client-side-only redaction for v1. Automatic PII redaction is a future nice-to-have (decision 2026-12-06); harden the OCR timeout/abort path and re-test before ever enabling. Design when enabled:
In `/api/check`, before the provider call:
- **tesseract.js** OCR per image, run **in parallel** across images, on **downscaled copies** (longest side ≤ 1,200 px — OCR pass only; Jev receives the §5-preprocessed versions).
- **Redact (black rectangles at word bounding boxes):** PH mobile patterns (`09\d{9}`, `+63\s?9\d{9}`, bare `9\d{9}` in number-like context), landlines, 4–8-digit OTP-like groups near keywords (code/OTP/password/one-time), email addresses.
- **Never redact:** URLs, sender handles/page names, amounts, dates — these are detection signal.
- **Failure policy (warn, not block):** OCR error/timeout → `422 redaction_unavailable` → user ack flow (§3). Never silently skip, never hard-block.
- **Budget risk (P1 must measure):** tesseract.js ≈ 1–4 s/image on 1024 MB serverless. 5 images in parallel may approach Vercel Hobby `maxDuration` (historically 10 s; verify current Fluid-compute allowance and set `maxDuration` to the max allowed). **Fallback if limits bite:** move the backstop client-side (tesseract.js WASM in browser, cached via Cache API after first use) — Layer 1 already burns user boxes client-side, so this only shifts the safety net.

## 7. Result semantics

### 7.1 Verdict mapping (handoff §5)
`choice=scam` + top prob ≥ threshold → **SCAM** · `choice=not_scam` + top prob ≥ threshold → **NOT SCAM** · `choice=invalid`, `refusal`, or any top prob < threshold → **INVALID** (banner label; the "can't tell yet" state).

### 7.2 Evidence-state bands (as built — Filipino display copy)
top prob ≥ 0.75 → **"Sigurado."** (high) · 0.5–0.75 → **"Siguro."** (moderate) · < 0.5 → **"Hindi sigurado — kailangan ng karagdagang konteksto."** (invalid path). Filipino copy wins over the earlier English lines (decision 2026-12-06). Bands are UI copy only; the abstention threshold (0.5) is the functional constant. Text size scales with the evidence tier. **Feature request (PRD §12.10, not built):** also display a numeric confidence level; never the API's `confidence` field.

### 7.3 Guidance copy (all wording server-side, versioned)
- **Static fallbacks** (`NEXT_STEPS`, `api/_templates.js`): scam — do not reply/send money/share codes; block; if you already shared info call your bank/e-wallet hotline and change passwords; report (1326 / PNP ACG / NBI). not_scam — no obvious threat indicators, not a guarantee; verify money/data asks via a trusted channel; re-check unexpected follow-ups. invalid — exactly three bullets: add more screenshots of the full conversation; include earlier messages; re-take blurry or cropped screenshots (test-locked).
- **On-demand classification** (§3.1): scam verdicts get type-keyed steps from `REMEDY_STEPS` (13 provisional types, PH reporting channels per type); not_scam verdicts get `MESSAGE_STEPS` (8 provisional message types). Refusal/abstention → the static fallback + an honest note; a best-guess type (0.5–0.6) carries a hedging note. The model returns classifications only — never user-facing prose.

## 8. PWA shell

- **Manifest:** name `modus`, short_name `modus`, standalone display, theme color. **Icons:** the SVG icon is used everywhere; PNG 192/512 + maskable icons are **deferred** (add before a public Play Store/TWA push). **`share_target`: deferred** (decision 2026-12-06) — not in the manifest; upload/paste/drop is the submission mechanism.
- **Service worker:** minimal — precache app shell for installability; **no runtime caching of API calls or images** (privacy: nothing persists client-side beyond the session).
- **HTTPS:** via Vercel (required for install, camera, clipboard).
- **Analytics (as built):** Vercel Web Analytics (`@vercel/analytics` `inject()`) — kept by user action 2026-11-30 and disclosed in both privacy surfaces (anonymous page-view/performance data; no cookies per Vercel; never screenshots or message content). Plus our own `/api/feedback` + request log.

## 9. Privacy & data handling (binding constraints)

1. **Raw screenshots never reach OpenRouter** — only Layer-1-boxed images do (Layer-2 backstop is OFF in v1). Client-side-only redaction is accepted and disclosed: the app does **not** guarantee all PII is removed; covering sensitive fields is the user's responsibility.
2. **No image persistence:** functions are stateless; images live in memory for the request duration only. No S3/Blob, no corpus storage in v1.0 (corpus consent + storage arrives with the flywheel phase, PRD P3).
3. **Consent (binding copy, decision 2026-12-06):** the current checkbox — *"I have read and agree to the Modus Privacy Policy"* — persisted in localStorage, shown until accepted; unchecking clears it. The privacy surfaces name the provider (OpenRouter) and model (Decider:free), explain client-only redaction, the on-demand remedy re-send to the same provider, and that the static "Why?" panel sends no images to a second model. → `consent.provider_transmission`.
4. **Privacy policy page** (static, live at `/privacy.html` + in-app screen): what's processed, why, retention (none), provider transmission, no accounts, analytics disclosure, feedback data (request_id + verdict, no images), contact. **Still being updated by the user**; known gaps in the public page: "thumbs up / down" wording is stale (UI is a one-way Helpful? heart) and the remedy re-send disclosure exists in-app but not yet on the public page. RA 10173 basis: consent + legitimate interest for the check itself.
5. **Request log fields:** request_id, timestamp, n_images, tokens, cost_usd, verdict, evidence_state, latency_ms, retry_count, ambiguous_billing flag; feedback rows add `helpful` + verdict. **No images.** Storage is per-instance memory (Redis deferred — §1); rows are effectively lost on Vercel instance recycle until Upstash is configured.
6. `.env` never committed (`.gitignore` in place); `.env.example` documents keys.

## 10. Config (env vars)

```
OPENROUTER_API_KEY=        # server-only
MODEL_ARM=decider          # keyword switch: decider|decider12|luna|jev|msdec|gemini
MODEL_SLUG=                # arbitrary-slug escape hatch when MODEL_ARM unset (was JEV_MODEL)
ABSTENTION_THRESHOLD=0.5
DAILY_COST_CAP_USD=5       # start low; raise deliberately
MOCK_MODE=1                # canned verdicts, no billing (was MOCK_JEV)
UPSTASH_REDIS_REST_URL/TOKEN=
TIER2_MODEL=               # placeholder until PH-language benchmark decides
TIER2_ENABLED=false        # flip when model chosen + latency measured
```

Full list with descriptions: `.env.example`. Legacy `JEV_*` / `MOCK_JEV` names
are no longer read (production and preview envs migrated 2026-11-29).

## 11. Tier-2 — `POST /api/explain` (gated OFF; static panel shipped)

- **As built (decision 2026-12-06):** the "Why is this a scam?" accordion is **shown** for scam verdicts and serves a static guidance panel (`static: true`, no images sent to a second model). The static panel is kept — users engage with it less; real Tier-2 is a future feature, not a launch blocker.
- **When `TIER2_ENABLED=1` (future):** request `{ images: [...same preprocessed set...], verdict, top_probability }` — stateless re-send; response `{ red_flags: string[2..4], scam_type, language, platform, next_steps_detail[] }`. Prompt: grounded-only extraction — flags must reference visible content; no speculation about unseen messages; Taglish output matches input language.
- **Blocked on:** model choice (PRD §12.2) + end-to-end latency measurement (S4-expand < 5s p95). Shares the daily cost cap with `/api/check`.

## 12. Acceptance criteria & test plan

**Contract tests (port study repo `tests/`):** strict parser (missing probabilities, refusal, malformed answers), retry classification (handoff §7 table), abstention boundary (0.499/0.5/0.501), criteria strings match `evalgate/contract.py` byte-for-byte.
**Client tests:** preprocessing matrix — HEIC/webp/PNG/JPEG inputs, EXIF-rotated captures, >1568px downsizes, <256px rejects, 10-image body-budget ladder, box burn-in correctness (pixel check).
**E2E smoke (user-run, billable, per working agreement):** 10–20 real screenshots through the deployed stack; verify verdicts, latency (end-to-end p50/p95), `usage.cost` logging, ordering eyeball check (handoff §8.3 — one multi-image thread with a deliberate chronological probe).
**Redaction backstop measurement (P1 gate):** OCR time per image on Vercel Hobby at 1/3/5 images; digit-pattern recall on 20 redacted test renders; decide server-vs-client fallback (§6.2).
**Security:** API key never in client bundle (build assertion); `/api/*` rejects browser-visible keys; daily cost cap verified by test exhaustion; CORS locked to our origin.

## 13. Open items (tracked, non-blocking for spec review)

1. `TIER2_MODEL` — from PH-language benchmark (blocks the future real Tier-2 only; static panel shipped).
2. Vercel `maxDuration` — 60s configured (`vercel.json`); the backstop must fit it before ever re-enabling (§6.2).
3. PNG-vs-JPEG accuracy A/B (§5 step 2) — 20-screenshot test during P1.
4. Domain name for the PWA (Vercel subdomain fine for prototype; custom domain before public launch).
5. Redis — **deferred** (decision 2026-12-06); in-memory cap best-effort, OpenRouter account spend limit is the real backstop (unconfirmed). Revisit for durable feedback/logs.
6. Feedback/log retention window (propose 30 days rolling; confirm with the privacy policy update).
7. Confidence-level display (feature request 2026-12-06 — PRD §12.10) and feedback-mechanism rehash (PRD §12.11).
8. Public `privacy.html` sync: remedy re-send disclosure + Helpful?-heart wording (user-owned update in progress).

## 14. Build order (suggested)

1. Repo scaffolding: Vite frontend + `/api/check` function skeleton on Vercel, env wiring, deploy pipeline.
2. Port `evalgate` contract behaviors to TS + contract tests (§12) — **before** any UI.
3. S1 + client preprocessing (§5) with test matrix.
4. S2 redaction preview (canvas boxing + burn-in).
5. Backend backstop OCR (§6.2) + measurement gate.
6. S3/S4 result screens with static templates + invalid path.
7. Consent copy, privacy policy page, PWA manifest + SW (§8, §9).
8. Cost cap + request log + feedback endpoint.
9. E2E smoke (user-run) + ordering eyeball check → **P1 exit review**.
10. Tier-2 wiring behind flag (when model decided).
