# modus — Initial App Version Spec (v1.0: F1 Screenshot Scam Check, PWA)

**Status:** Draft for review
**Date:** 2026-11-11
**Sources of truth:** `PRD.md` v0.3 (product), `JEV_INTEGRATION_HANDOFF.md` (verified API contract — §refs below point at it)
**Scope:** F1 classifier only. F2 game, accounts, corpus storage, Tier-2 auto-invocation, native apps = **out of scope** (separate specs).

---

## 1. Architecture overview

```
[Browser — PWA]
  S1 Add (1–10 images, reorder)
  S2 Redaction preview (manual black boxes, burnt in client-side)
  → client preprocessing (format/EXIF/size — §5)
  → POST /api/check  (JSON, base64 images + consent flags)
[Vercel serverless function — Node.js, stateless]
  → server redaction backstop (tesseract.js digit-pattern OCR — §6.2)
  → build Jev request (images-only, ordered — handoff §2)
  → POST https://openrouter.ai/api/alpha/decisions  (handoff §1)
  → strict parse + abstention + error policy (handoff §4, §5, §7)
  → response: verdict + probabilities + static next steps
[Browser]
  S4 Result → optional "Why is this a scam?" → POST /api/explain (Tier-2)
```

**Stack decisions:**
- **Frontend:** static PWA served by Vercel. Implementation-free choice: Vite + vanilla TS or Preact — behavior is spec'd here, framework is not. Canvas API for all image work.
- **Backend:** Vercel serverless functions in **Node.js** (not Python): the redaction backstop needs tesseract.js (WASM, Node-native); pytesseract requires system binaries that don't fit serverless. Port the *behaviors* of `evalgate/jev.py`, `contract.py`, `runlog.py` (study repo) to TS — the contract is small: request builder, strict parser, retry/backoff, abstention, cost logging.
- **Keys:** `OPENROUTER_API_KEY` in Vercel env (server-only, never exposed to client — handoff §1). Client calls only our functions.
- **Persistence (v1, minimal):** no image storage, ever (§9). Request log + cost counters + feedback in **Upstash Redis free tier** (or Vercel KV equivalent). If even that is unwanted for v1.0: function logs only, cost cap enforced via daily counter in Redis — the counter is required, logs alone can't gate spend.

## 2. Screens & flows

Single-page app, one screen at a time, per PRD §6 wireframes.

### S1 — Add
- Photos top (horizontal strip, numbered badges 1…n in send-order), bottom row: **[+ Add] [Submit]** (Submit disabled until ≥1 image).
- Add sources: file picker (`accept="image/*"`), clipboard paste, camera (`capture` attribute). Android Chrome installed-PWA also gets **Web Share Target** (manifest §8) landing directly on S2 with images pre-loaded. iOS: upload flow only (share target unsupported — PRD §12 resolved).
- Reorder: drag or ←/→ move buttons per badge. Order = chronological conversation order, user-controlled; no auto-sort.
- Limits: max **5** images. Per-image client checks (§5) run on add; violations show inline fix/reject messages (handoff §3 table).
- Guidance text: *"Include the sender header (name/number) and as much of the thread as you can. Add screenshots in conversation order."*

### S2 — Redaction preview
- Each image shown with an overlay canvas; user drags to draw solid black boxes; tap box to delete. Per-image pager.
- Info line: *"Black out anything sensitive — names, numbers, addresses. We'll also auto-blank phone numbers and codes on our server before analysis."*
- Bottom row: **[Back] [Submit]**.
- On Submit: boxes are **burnt into the pixels** client-side (flatten to canvas), then preprocessing (§5), then upload. Box coordinates are never sent — the server receives already-boxed images.

### S3 — Processing
- Progress states: "Redacting numbers…" → "Analyzing…" → result. Client-side spinner with elapsed time; no fake stage precision.
- Budget: p95 end-to-end < 5s target (PRD §10); show a "taking longer than usual" note at 8s, cancel button always available.

### S4 — Result
Layout order:
1. **Verdict banner:** `SCAM` (red) / `NOT SCAM` (green) / `CAN'T TELL YET` (amber).
2. **Evidence state** (from top probability — §7.2 bands): "High confidence" / "Some uncertainty — more context would help" / (invalid path only) "Limited evidence". Never display the API's `confidence` field (handoff §4 — it is distribution concentration, not a scam probability).
3. **What to do now** — static templates per verdict (§7.3). Always includes *verify through another channel* for ambiguous/not-scam-adjacent cases.
4. **"Why is this a scam?"** expand button (scam verdict only) → `POST /api/explain` → 2–4 🚩 red-flag bullets + `scam_type` + detailed next steps. Free, no registration (PRD decided). Loading + failure states; failure = "explanation unavailable right now" without disturbing the verdict.
5. **Not-scam verdict wording:** *"No obvious threat indicators found"* + limitation line (isthisspam pattern) — never "this is safe".
6. **CTAs:** [Check another] [Share result] (Web Share API / clipboard fallback; shares text summary + site URL, never the images) [Report to authorities] (static info: 1326 National Anti-Scam Hotline, PNP ACG, NBI Cybercrime links) [👍/👎 Was this helpful?] → `POST /api/feedback`.
7. **Disclaimer (always visible):** *"modus uses AI and may make mistakes. Verify before acting."*

### S4-invalid — Can't tell yet
- Top probability < 0.5, OR verdict `invalid`, OR refusal (all collapse to this state — handoff §5).
- Body: *"We don't have enough to judge yet."* + checklist of fixes: add more screenshots (returns to S1 **with existing images kept**), include the sender header, add earlier messages, re-shoot blurry crops.
- Never a dead end (PRD F1.5).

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
| 413-equivalent (400 + code) | body > 4MB after client compression ladder failed | "remove an image or re-shoot" |
| 422 | upstream `400/413` from Jev = image violates constraints (handoff §3/§7) | show specific fix (format/size), **no auto-retry** |
| 422 + `code: "redaction_unavailable"` | backstop OCR failed/timed out (§6.2) | **warn, don't block:** "Auto number-blanking unavailable — please double-check your boxes" → [Submit anyway] re-posts with `redaction_ack: true` |
| 502 | upstream 5xx/529 exhausted retries | "service busy — try again" |
| 504 + `code: "billing_ambiguous"` | function/upstream timeout (handoff §7) | "we couldn't confirm the result — you may re-check"; increments ambiguous-billing counter |

Malformed `answers` from Jev → logged, surfaced as 502-class "try again" — **never invent a verdict** (handoff §4).

## 4. Backend — Jev call (port from `evalgate/`, don't re-derive)

1. **Route/model:** `POST https://openrouter.ai/api/alpha/decisions`, model selected via env `MODEL_ARM` keyword (table in `api/_models.js`; Production `decider` = `perplexity/pplx-decider-v1.3:free`) or the `MODEL_SLUG` escape hatch (default `typesafe/jev-1.14`, dated snapshot; never `jev-latest` in prod — handoff §1). Do not use `/api/v1/systemone` (404s).
2. **Request build:** `state` = ordered array of `image_url` data-URL parts, images only — **no scenario text** (D5, handoff §2). `questions.verdict` = choice with `criteria` for `scam | not_scam | invalid`. **Reuse the exact frozen criteria strings from `evalgate/contract.py`** — verdicts are conditioned on that wording; reword only via a recorded re-benchmark.
3. **Strict parse (handoff §4):** only `type` + `choice` required; `probabilities`/`confidence` optional → both branches handled; `type:"refusal"` → `invalid`; invalid-choice and refusal collapse identically; log `usage.cost` verbatim.
4. **Abstention:** top probability < `ABSTENTION_THRESHOLD` (env, default **0.5**) → `invalid`/limited-evidence path. Threshold tunable on dev, frozen + recorded per release (handoff §5).
5. **Retries (handoff §7):** transient set {429, 500, 502, 503, 504, 529} → exponential backoff, **max 2 retries**, honor `Retry-After`. {400, 413} and {401, 403, 404} → never retry. Timeouts = `billing_ambiguous`, counted, not silently retried beyond the cap (no idempotency key exists — retries can double-bill).
6. **Cost guards:** per-request `usage.cost` logged to Redis with request_id; **daily spend counter** with env `DAILY_COST_CAP_USD` → at cap, `/api/check` returns 503 "daily limit reached" (protects against runaway/abuse; free product with no auth needs this).

## 5. Client preprocessing (before upload)

Per handoff §3 constraints — enforce client-side, in this order:
1. **Decode** via `createImageBitmap`/canvas (handles EXIF orientation automatically in modern browsers; re-encode **strips EXIF** — satisfies rotate-then-strip).
2. **Format:** re-encode to **PNG first** (text screenshots stay crisp); if projected body > 4MB (Vercel function limit), compression ladder: PNG→JPEG q0.85 → q0.75 → downscale. *(P1 task: A/B JPEG-vs-PNG verdict accuracy on 20 real screenshots — if JPEG doesn't degrade accuracy, default to it for size.)*
3. **HEIC/webp:** decoded-and-re-encoded like any input (iOS HEIC decodes natively in Safari; Android webp in Chrome). Output is always PNG/JPEG.
4. **Size clamp:** longest side ≤ **1,568 px**, shortest side ≥ **256 px** (reject undersized crops at add-time with "image too small — include more of the thread"), total pixels within 78,400–2,458,624 per image.
5. **Body budget:** sum of base64 payloads ≤ **4 MB** → ladder in step 2; if still over at 5 images, ask user to drop one.

## 6. Redaction — two layers (decided; all-OSS, $0 marginal)

### 6.1 Layer 1 — client manual boxes (primary)
S2 flow above. User judgement is the quality guarantee for names/faces/addresses — no automated tool handles Filipino names in chat headers reliably, and the user knows their own PII. Burnt into pixels pre-upload; raw pixels with user boxes applied are the *only* version that leaves the device.

### 6.2 Layer 2 — server digit-pattern backstop (safety net)
In `/api/check`, before the Jev call:
- **tesseract.js** OCR per image, run **in parallel** across images, on **downscaled copies** (longest side ≤ 1,200 px — OCR pass only; Jev receives the §5-preprocessed versions).
- **Redact (black rectangles at word bounding boxes):** PH mobile patterns (`09\d{9}`, `+63\s?9\d{9}`, bare `9\d{9}` in number-like context), landlines, 4–8-digit OTP-like groups near keywords (code/OTP/password/one-time), email addresses.
- **Never redact:** URLs, sender handles/page names, amounts, dates — these are detection signal.
- **Failure policy (warn, not block):** OCR error/timeout → `422 redaction_unavailable` → user ack flow (§3). Never silently skip, never hard-block.
- **Budget risk (P1 must measure):** tesseract.js ≈ 1–4 s/image on 1024 MB serverless. 5 images in parallel may approach Vercel Hobby `maxDuration` (historically 10 s; verify current Fluid-compute allowance and set `maxDuration` to the max allowed). **Fallback if limits bite:** move the backstop client-side (tesseract.js WASM in browser, cached via Cache API after first use) — Layer 1 already burns user boxes client-side, so this only shifts the safety net.

## 7. Result semantics

### 7.1 Verdict mapping (handoff §5)
`choice=scam` + top prob ≥ threshold → **SCAM** · `choice=not_scam` + top prob ≥ threshold → **NOT SCAM** · `choice=invalid`, `refusal`, or any top prob < threshold → **CAN'T TELL YET**.

### 7.2 Evidence-state bands (display copy, tunable)
top prob ≥ 0.75 → "High confidence" · 0.5–0.75 → "Some uncertainty — more context would help" · < 0.5 → limited-evidence/invalid path. Bands are UI copy only; the abstention threshold (0.5) is the functional constant.

### 7.3 Static next-step templates (no model, per verdict)
- **scam:** 1) Do not reply, send money, or share OTPs/codes. 2) Block the sender. 3) If you already shared info: call your bank/e-wallet hotline now, change passwords. 4) Report: 1326 hotline / PNP ACG / NBI.
- **not_scam:** 1) No obvious threat indicators — not a guarantee. 2) If asked for money/data, verify via a channel you already trust (official app/site/known number). 3) Unexpected follow-ups: re-check before acting.
- **invalid:** the S4-invalid checklist (§2).

## 8. PWA shell

- **Manifest:** name `modus`, short_name `modus`, standalone display, theme color, icons (192/512 + maskable), **`share_target`**: method POST to `/share` route accepting `image/*` files (Android Chrome only; harmless elsewhere).
- **Service worker:** minimal — precache app shell for installability; **no runtime caching of API calls or images** (privacy: nothing persists client-side beyond the session).
- **HTTPS:** via Vercel (required for install, camera, clipboard).
- No analytics scripts in v1.0 beyond our own `/api/feedback` + request log.

## 9. Privacy & data handling (binding constraints)

1. **Raw screenshots never reach OpenRouter** — only Layer-1-boxed, Layer-2-backstopped images do.
2. **No image persistence:** functions are stateless; images live in memory for the request duration only. No S3/Blob, no corpus storage in v1.0 (corpus consent + storage arrives with the flywheel phase, PRD P3).
3. **Consent copy at first Submit** (checkbox, persisted in localStorage so it's shown once): *"Images you submit — after your redactions — are sent to OpenRouter (Jev model) for analysis, and to our server for number-blanking. We don't store your images. See Privacy Policy."* → `consent.provider_transmission`.
4. **Privacy policy page** (static, required at launch): what's processed, why, retention (none), provider transmission (OpenRouter/TypeSafe), no accounts, feedback data (request_id + thumbs, no images), contact. RA 10173 basis: consent + legitimate interest for the check itself.
5. **Request log fields (Redis):** request_id, timestamp, n_images, tokens, cost_usd, verdict, evidence_state, latency_ms, retry_count, ambiguous_billing flag. **No images, no probabilities needed for abuse-debugging beyond verdict.**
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

## 11. Tier-2 — `POST /api/explain` (gated, model TBD)

- **Request:** `{ images: [...same preprocessed set...], verdict, top_probability }` — stateless re-send; no server-side image retention to reference.
- **Response:** `{ red_flags: string[2..4], scam_type, language, platform, next_steps_detail[] }`.
- Prompt: grounded-only extraction — flags must reference visible content; no speculation about unseen messages; Taglish output matches input language.
- **Blocked on:** model choice (PRD §12.2) + end-to-end latency measurement (must keep S4-expand < 5s p95). Ships behind `TIER2_ENABLED`; until then the "Why?" button is hidden (not disabled-with-teaser).

## 12. Acceptance criteria & test plan

**Contract tests (port study repo `tests/`):** strict parser (missing probabilities, refusal, malformed answers), retry classification (handoff §7 table), abstention boundary (0.499/0.5/0.501), criteria strings match `evalgate/contract.py` byte-for-byte.
**Client tests:** preprocessing matrix — HEIC/webp/PNG/JPEG inputs, EXIF-rotated captures, >1568px downsizes, <256px rejects, 5-image body-budget ladder, box burn-in correctness (pixel check).
**E2E smoke (user-run, billable, per working agreement):** 10–20 real screenshots through the deployed stack; verify verdicts, latency (end-to-end p50/p95), `usage.cost` logging, ordering eyeball check (handoff §8.3 — one multi-image thread with a deliberate chronological probe).
**Redaction backstop measurement (P1 gate):** OCR time per image on Vercel Hobby at 1/3/5 images; digit-pattern recall on 20 redacted test renders; decide server-vs-client fallback (§6.2).
**Security:** API key never in client bundle (build assertion); `/api/*` rejects browser-visible keys; daily cost cap verified by test exhaustion; CORS locked to our origin.

## 13. Open items (tracked, non-blocking for spec review)

1. `TIER2_MODEL` — from PH-language benchmark (blocks §11 flip only).
2. Vercel Hobby `maxDuration` current allowance — verify at P1 start (§6.2 risk).
3. PNG-vs-JPEG accuracy A/B (§5 step 2) — 20-screenshot test during P1.
4. Domain name for the PWA (Vercel subdomain fine for prototype; custom domain before public launch).
5. Redis-vs-Vercel-KV final pick (both free-tier viable; spec assumes Upstash).
6. Feedback/log retention window (propose 30 days rolling; confirm with privacy policy draft).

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
