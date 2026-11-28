# Handoff: Jev Tier-1 Integration (from the eval-first study)

**From:** `modus_decisions_gate` (P0 eval-first study, §7.1 of `PRD.md`)
**To:** `modus` — ScamCheck PH product repo (`PRD.md` v0.2)
**Date:** 2026-11-10
**Purpose:** everything the web/Android integrator needs to wire Tier-1 (Jev verdict) into the product, assuming the eval study reaches a "proceed" outcome.

> **Evidence status — read first.** Stage 0 (contract + live smoke) **passed** against the real API: endpoint, request/response schema, image handling, probabilities, and the cost model are all **verified from live calls**. Stage 1 so far is a **synthetic scaffold** (~120 rendered items, ~79-item locked-test run) — it proves the *pipeline and contract* work end-to-end, **not** Filipino/Taglish accuracy. The `language` labels are metadata, not a capability result. Real-corpus accuracy + language validation are still pending. This doc records **verified API facts** (safe to build against) and clearly flags everything still **assumed**.

---

## 1. Endpoint & auth

- **Route:** `POST https://openrouter.ai/api/alpha/decisions`
  - Do **not** use `/api/v1/systemone/...` — that's the TypeSafe SDK surface, a different envelope, and returned 404 when mistaken for the decisions route.
- **Model:** pin an explicit dated snapshot per release, e.g. `typesafe/jev-1.14`. The alias `~typesafe/jev-latest` exists but should not be what you ship — pin the dated id (record it in the run/release manifest) so a silent upstream swap doesn't change verdicts under you. `1.13` also exists.
- **Auth:** OpenRouter bearer key. **Server-side only.** The client must never hold or send the key.
- **Every image request runs TypeSafe long-context mode** — slower and slightly less accurate than text-only. Budget latency accordingly (§6).

## 2. Request shape (verified)

Top-level keys: `model`, `state`, `questions`.

```json
{
  "model": "typesafe/jev-1.14",
  "state": [
    "GCash-style parcel-fee smishing thread, chronological.",
    { "type": "image_url", "image_url": { "url": "data:image/png;base64,<b64 shot 1>" } },
    { "type": "image_url", "image_url": { "url": "data:image/png;base64,<b64 shot 2>" } }
  ],
  "questions": {
    "verdict": {
      "type": "choice",
      "instructions": "You are screening a Philippine scam-report screenshot.",
      "criteria": {
        "scam": "...",
        "not_scam": "...",
        "invalid": "not a message screenshot, unreadable, or insufficient evidence"
      }
    }
  }
}
```

- **`state` is an ordered array** mixing plain strings (text context) and image parts. Images are read in array order. Native multi-image is verified live through **10 screenshots**: the 2026-11-24 ten-image probe returned `200`, parsed probabilities, 11,452 input tokens, $0.000480984, and 641.7 ms. Strict semantic ordering still needs the manual capture eyeball (see §8).
- **`criteria` maps each label to guidance**; `instructions` is optional. The label set `scam | not_scam | invalid` is the product's verdict vocabulary directly.
- **Text in `state` is allowed but the study's protocol is images-only** — `scenario_context` was deliberately never sent to the classifier (screenshots-only, per study decision D5). For the product Tier-1, keep it images-only too: the model should judge what the user sees, not a description. If you later add text, re-benchmark.

## 3. Image constraints (verified — enforce client-side)

| Constraint | Value | If violated |
|---|---|---|
| Format | PNG or JPEG only (**no webp**) | `400` |
| Side length | 256–1,568 px each side | `<256` → `400`; `>`1568 or area limits → `413` |
| Total pixels | 78,400–2,458,624 px | outside → `400`/`413` |
| Decoded size | ≤16 MiB/image, ≤32 MiB body | `413` |
| **EXIF orientation** | **NOT applied by the API** | **rotate client-side before base64 encoding** |

**Integrator checklist (web + Android):**
1. Convert any webp/HEIC to PNG/JPEG before the call.
2. Apply EXIF orientation (rotate/flip) then strip EXIF — otherwise upside-down screenshots pass validation and silently hurt accuracy.
3. Clamp to the size window above (downscale oversized phone captures; reject/reframe undersized crops).
4. Base64-encode as `data:image/png;base64,...` (or `image/jpeg`).
5. Android camera/share-sheet images are usually fine after steps 1–3; watch for very high-MP phones triggering `413`.

## 4. Response shape (verified)

```json
{
  "id": "req-...",
  "model": "typesafe/jev-1.14-<dated-snapshot>",
  "provider": "...",
  "answers": {
    "verdict": {
      "type": "choice",
      "choice": "scam",
      "probabilities": { "scam": 0.82, "not_scam": 0.12, "invalid": 0.06 },
      "confidence": 0.82
    }
  },
  "usage": {
    "input_tokens": 2642,
    "output_tokens": 0,
    "cost": 0.000110964,
    "cost_details": { "...": "..." },
    "is_byok": false
  }
}
```

**Parsing rules (be strict — never silently repair):**
- Only `type` + `choice` are **required**. `probabilities` and `confidence` are **optional** and may be absent → handle both branches.
- `type:"refusal"` = Jev's native abstention (no value/probabilities) → **map to `invalid`**. Note: an out-of-domain image can also return a normal `invalid` *choice* (observed live), so `invalid` is reachable via two paths — treat both as `invalid`.
- `confidence` is a **distribution-concentration** metric, distinct from the top probability — don't present it as "the probability this is a scam" in UI.
- `usage.cost` is the **measured charge in USD credits** — prefer it over recomputing from tokens. Log it per request for cost accounting.
- Malformed/unparseable `answers` → record as an error/`invalid`, surface a retry, do **not** invent a verdict.

## 5. Verdict semantics → UI mapping

| Model output | Product verdict | Result-screen behavior (PRD F1) |
|---|---|---|
| `scam` (prob ≥ threshold) | Scam | red-flag explanation (Tier-2 LLM) + next steps |
| `not_scam` | Not Scam | "no obvious threat indicators" wording, disclaimer |
| `invalid` / `refusal` / low-confidence | Invalid | **"Add more screenshots"** / ask sender+platform CTA — never dead-end |

- **Abstention threshold:** study default 0.5 on top probability; anything below → `invalid`. Tune on dev, freeze, and record the value used. This maps directly to the "Limited evidence" honesty state.
- **`scam_type` is NOT returned.** Jev is non-generative — it returns only the typed choice (+probabilities). `scam_type`, `language`, `platform`, `red_flags[]`, `next_steps[]` in the PRD §6 metadata schema must come from **Tier-2 (small generative LLM)**, not from Tier-1. Don't try to infer scam_type from prose — there is none.

## 6. Cost & latency (measured on Stage 0)

Cost model fit exactly across all Stage 0 probes:
- `input_tokens ≈ 440 + 1101 × (n_images)`; `cost = tokens × $0.042 / 1e6`; **output free**.
- Per check: text-only $1.89e-5 · 1 img $6.5e-5 · 2 img $1.11e-4 · **5 img $2.5e-4** (measured). **10 img $0.000480984** (measured 2026-11-24: 11,452 input tokens, 641.7 ms). Six-check Stage 0 total: **$0.0009899**; reconcile against the OpenRouter usage page before treating it as billing-confirmed.
- **Latency (measured, 79-item run):** p50 ≈ 618 ms, p95 ≈ 792 ms per single call (image probes in long-context mode). Comfortably inside the PRD "time-to-verdict p95 < 5s" budget even with one Tier-2 explanation call + retries — but measure end-to-end with the explanation LLM included, not Tier-1 alone.

## 7. Error handling & retries (verified)

| Status | Meaning | Action |
|---|---|---|
| `529` `system_overloaded` | provider busy (observed live) | **transient — retry with backoff** (bounded) |
| `429 / 500 / 502 / 503 / 504` | transient | retry, bounded |
| `400 / 413` | image format/size | **don't retry** — fix the image (§3) |
| `401 / 403 / 404` | auth/route | **don't retry** — config bug |

- Retry only on the transient set; cap attempts.
- **Timeouts are `billing_ambiguous`** — the provider may have accepted and charged a call you never saw complete. Any cost cap bounds *recorded* spend only. Keep a per-session runaway cap as a guard.
- **Idempotency key: undocumented** for this route. Until confirmed, assume retries can double-bill (hence the ambiguous flag). If OpenRouter later confirms a header, set it.

## 8. Still ASSUMED (do not ship as proven)

1. **Filipino/Taglish accuracy** — unverified; scaffold's `language` tags are metadata. Pending real corpus. ← the whole reason this study gates product work.
2. **Real scam detection precision/recall** — Stage 1 was synthetic plumbing; the ~high accuracy there proves the harness works, not the classifier.
3. **Strict multi-image chronological ordering** — docs + live 2-/5-/10-image calls succeed and parse; the sanitized ten-image request contains ten image parts in order, but the final manual eyeball that semantic image *order* is preserved remains open. Verify once against your own captures before relying on ordering for multi-shot threads.
4. **Stage 2 confirmation** — deferred; this handoff assumes a favorable outcome per the current go-ahead. If Stage 2 changes thresholds/floors, update §5.

## 9. Architecture fit (maps to PRD §7)

- **Client (Android/web):** share-sheet/upload/camera → on-device PII redaction (ML Kit) → image preproc (§3: webp→png/jpeg, EXIF-rotate, size clamp) → **POST to your backend**, never to OpenRouter directly.
- **Backend (stateless):** holds the key; builds the `state` array (§2, images in chronological order); calls `/api/alpha/decisions`; strict-parses (§4); applies abstention threshold (§5); returns the 3-way verdict + probabilities + measured cost. **Tier-2 generative LLM** fills `red_flags/next_steps/scam_type/language/platform` only when verdict=scam or user expands.
- **`invalid` path:** trigger the "Add more screenshots"/context follow-up UI (§5), don't dead-end.
- **Privacy:** client-side redaction before upload is the default posture; RA 10173 consent before storing/training any submission; provider-transmission consent covers sending redacted images to OpenRouter. Raw unredacted screenshots should never reach the API.

## 10. Request/response examples to reuse

- Canonical request builder, strict parser, retry/backoff, abstention, cost accounting, and per-run manifest live in the study repo (`evalgate/jev.py`, `evalgate/contract.py`, `evalgate/runlog.py`, `evalgate/harness.py`) — proven against the live API. Port those behaviors rather than re-deriving the contract.
- Verified run captures (masked): `runs/stage0-*` (contract + cost model), `runs/test-*` (79/79 ok, $0.0108 total).

---

**Bottom line for the integrator:** the API contract, image rules, response schema, cost, latency, and error behavior are safe to build against now (§1–§7, §9). Keep Tier-1 images-only and strict-parsing, source all explanation fields from Tier-2, and treat §8 as open until the real corpus lands.
