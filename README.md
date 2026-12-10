# modus

PH scam-detection PWA (v1.0: F1 screenshot check). Send 1–10 screenshots of a
conversation, get a **Scam / Not Scam / Invalid** verdict from OpenRouter's
Decider:free decision model (`perplexity/pplx-decider-v1.3:free` in Production),
with a static "Why is this a scam?" panel (Tier-2 remains off).

See `PRD.md` for product scope, `SPEC.md` for the implementation spec, and
`JEV_INTEGRATION_HANDOFF.md` for the verified API contract.

## Quickstart (local, mock mode — no API key, no billing)

```bash
cp .env.example .env      # MOCK_MODE=1 is the default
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

`MOCK_SCAM_TYPE` picks the type returned by the on-demand "What to do now"
lookup (`/api/remedy`, scam verdicts): any of the 13 taxonomy slugs (default
`investment`), or `refusal` / `lowconf` to exercise the generic-steps fallback.
`MOCK_MESSAGE_TYPE` does the same for "What is this then" (not_scam verdicts):
8 message slugs (default `personal`), or `refusal` / `lowconf`.

Frontend dev loop with hot reload: `npm run dev` (Vite on :5173 proxies `/api`
to :3000 — run `npm run dev:api` alongside).

## Game demo (local only)

A segregated “Spot the Scam” demo lives at `game.html` (Open
http://localhost:3000/game.html after `npm run build && npm start`). It is not
linked from F1 and is not deployed. Every current item is a scam; the UI says so
explicitly. The answer key is generated from the ignored `data/` tree:

```bash
npm run game:key     # strict inventory check + data/answers.json
npm run build
npm start            # → /game.html
```

The generated `data/answers.json` is never committed; `predev`/`prebuild`/`prestart`
generate the key in lenient mode so an F1 build without the corpus still works.
For the Vite HMR loop, run `npm run dev:api` alongside `npm run dev` (the
`/data` proxy points at :3000). See `GAME_PLAN.md` for scope and limitations.

## Live mode (real OpenRouter calls)

**You run live calls yourself, with your own key.**

1. `cp .env.example .env`
2. Set `OPENROUTER_API_KEY=sk-or-v1-...` and `MOCK_MODE=0` in `.env`; set `MODEL_ARM=decider` to match Production (or `MODEL_SLUG=perplexity/pplx-decider-v1.3:free`).
3. `npm start`, submit screenshots as usual.

To switch decision arms without remembering slugs, set `MODEL_ARM` to a keyword:
`decider` (v1.3:free), `decider12`, `luna`, `jev`, `msdec`, or `gemini`
(table in `api/_models.js`). It overrides `MODEL_SLUG` and applies to both
`/api/check` and `/api/remedy`. Unknown keywords — and the chat benchmark arms
`luna-text` / `qwen` / `control`, which need a chat adapter the app doesn't
have — fail loudly with `500 config_error`. The served model snapshot is
recorded in every response and request log.

Guards: `DAILY_COST_CAP_USD` (default $5) → 503 when exceeded; per-check cost
is measured from `usage.cost` and logged (metadata only, never image bytes).
Production Decider:free currently reports $0/check, subject to provider quotas.
Paid alternatives such as Jev historically cost ≈ $0.00025 for five images.
Timeouts are flagged `billing_ambiguous` (504) because the provider may have
charged a call that never completed.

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
touch-redaction gestures, screen-specific canvas scrolling, and the Jev
image-dimension math. Criteria strings are
asserted byte-identical to the frozen study contract (and cross-checked against
`modus_decisions_gate/evalgate/contract.py` when that repo is present).

API smoke test against a running server (mock mode):
`node scripts/e2e-check.mjs 3000`

## Deploy (Vercel)

`vercel.json` is configured (Vite framework, SPA rewrites, 60s functions).
Set the same env vars from `.env.example` in the Vercel project settings.
The backend is plain ESM JavaScript — no server build step.

The deployed app is at https://modusph.vercel.app. Production runs `perplexity/pplx-decider-v1.3:free` with a server-only key and mock mode off (`MOCK_MODE=0`, formerly `MOCK_JEV=0`). An initial live check failed with `502` because OpenRouter rejected the original key; after the user replaced the key in both `.env` and Vercel, they confirmed that the app works and API calls are routed correctly. The model catalog confirms the slug is live, free, and image-capable. The Layer-2 Tesseract backstop remains disabled, and the user accepted client-side-only redaction for v1.
PNG icons (`icon-192.png` etc.) are deferred — the SVG icon is used everywhere;
add PNGs before a public Play Store/TWA push.

## License

The application software is available under the MIT License; see [LICENSE](./LICENSE).
Datasets, images, annotations, and other non-software content are excluded and
remain all rights reserved unless separately licensed or permitted in writing.

## Layout

```
api/            Vercel serverless functions (plain ESM JS)
  check.js      POST /api/check — the verdict endpoint
  explain.js    POST /api/explain — Tier-2, static guidance unless TIER2_ENABLED=1
  remedy.js     POST /api/remedy — on-demand scam-type / message-type lookup + keyed steps
  feedback.js   POST /api/feedback — 👍/👎 logging
  _*.js         non-route helpers (criteria, parser, redaction, store, ...)
src/            frontend (Vite + vanilla TS): S1 add → S2 redact → S3 processing → S4 result
scripts/dev-server.mjs   single-origin local server (static dist/ + /api/*)
tests/          node --test suites
public/         PWA shell: manifest, sw.js, icon.svg, privacy.html
```
