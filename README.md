# modus

PH scam-detection PWA (v1.0: F1 screenshot check). Send 1–5 screenshots of a
conversation, get a **Scam / Not Scam / Invalid** verdict from the Jev decision
model (`typesafe/jev-1.14` via OpenRouter), with a free "Why is this a scam?"
explanation button (Tier-2, off by default).

See `PRD.md` for product scope, `SPEC.md` for the implementation spec, and
`JEV_INTEGRATION_HANDOFF.md` for the verified API contract.

## Quickstart (local, mock mode — no API key, no billing)

```bash
cp .env.example .env      # MOCK_JEV=1 is the default
npm install
npm run build
npm start                 # → http://localhost:3000
```

Open http://localhost:3000, accept the consent checkbox, add a screenshot,
and submit. In mock mode the verdict comes from canned payloads that exercise
the full strict-parse → abstention → UI pipeline.

### Testing every verdict branch without billing

Set `MOCK_VERDICT` in `.env` and restart:

| `MOCK_VERDICT` | Exercises |
|---|---|
| `scam` (default) | red-flag result, high evidence |
| `not_scam` | green result + limitation copy |
| `invalid` | "Add more screenshots" CTA |
| `lowconf` | abstention (top prob 0.45 < 0.5) → invalid |
| `refusal` | Jev native refusal → invalid |
| `noprob` | choice without probabilities (optional branch) |
| `malformed` | ContractError → 502 "try again" (never invents a verdict) |

Frontend dev loop with hot reload: `npm run dev` (Vite on :5173 proxies `/api`
to :3000 — run `npm run dev:api` alongside).

## Live mode (real OpenRouter calls — costs money)

**You run billable calls yourself, with your own key.**

1. `cp .env.example .env`
2. Set `OPENROUTER_API_KEY=sk-or-v1-...` and `MOCK_JEV=0` in `.env`
3. `npm start`, submit screenshots as usual.

Guards: `DAILY_COST_CAP_USD` (default $5) → 503 when exceeded; per-check cost
is measured from `usage.cost` and logged (metadata only, never image bytes).
A 5-image check costs ≈ $0.00025. Timeouts are flagged `billing_ambiguous`
(504) because the provider may have charged a call that never completed.

## Optional: Layer-2 redaction backstop

Off by default (`REDACTION_BACKSTOP_ENABLED=0`). When enabled locally, the
server OCRs each image (tesseract.js) and blanks PH phone / email / OTP digit
patterns before calling Jev. Layer-1 (client manual black boxes) is always the
primary protection. If backstop tooling is unavailable at runtime the API
returns 422 `redaction_unavailable` → the UI warns (never silently proceeds)
and offers a re-submit with `redaction_ack`.

## Tests

```bash
npm test
```

Covers: strict parser branches (choice/refusal/noprob/malformed/probability
sum + label set), abstention boundaries (0.499/0.5/0.501), evidence bands,
retry policy, cost accounting, mock-payload pipeline, redaction pure rules,
and the Jev image-dimension math. Criteria strings are asserted byte-identical
to the frozen study contract (and cross-checked against
`modus_decisions_gate/evalgate/contract.py` when that repo is present).

API smoke test against a running server (mock mode):
`node scripts/e2e-check.mjs 3000`

## Deploy (Vercel)

`vercel.json` is configured (Vite framework, SPA rewrites, 60s functions).
Set the same env vars from `.env.example` in the Vercel project settings.
The backend is plain ESM JavaScript — no server build step.

Note: the Layer-2 Tesseract backstop is not yet verified on Vercel serverless;
a deployment test with `REDACTION_BACKSTOP_ENABLED=1` is a pre-production gate
(see PRD). Until then, Layer-1 client redaction is the deployed protection.
PNG icons (`icon-192.png` etc.) are deferred — the SVG icon is used everywhere;
add PNGs before a public Play Store/TWA push.

## Layout

```
api/            Vercel serverless functions (plain ESM JS)
  check.js      POST /api/check — the verdict endpoint
  explain.js    POST /api/explain — Tier-2, 501 unless TIER2_ENABLED=1
  feedback.js   POST /api/feedback — 👍/👎 logging
  _*.js         non-route helpers (criteria, parser, redaction, store, ...)
src/            frontend (Vite + vanilla TS): S1 add → S2 redact → S3 processing → S4 result
scripts/dev-server.mjs   single-origin local server (static dist/ + /api/*)
tests/          node --test suites
public/         PWA shell: manifest, sw.js, icon.svg, privacy.html
```
