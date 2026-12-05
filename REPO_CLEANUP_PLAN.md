# Repo bloat and dead-code review

Status: **complete**. Removed the two unused exports, corrected the stale Vite comment, passed the test, typecheck, and coverage runs, and decided the optional helper-extraction pass is not needed.

Date measured: 2026-12-05. Branch state at measurement: working tree of `modus` (PH scam-detection PWA).

## Finding

The git repo is already small. A cleanup pass should hunt unused exports in the API, and keep disk-only files out of that hunt.

Tracked source is about **351 KB across 44 files**. The biggest tracked files are `PRD.md` (62 KB), `package-lock.json`, and `src/main.ts` (39 KB). `api/`, `src/`, and `tests/` together are under 200 KB.

The heavy files are local and already gitignored:

| Path | Size | In git? |
|---|---|---|
| `node_modules` | ~84 MB | no |
| `eng.traineddata` | 5.2 MB | no |
| `.deck/` screenshots | ~0.6 MB | no |

Deleting those does not shrink the repo. `node_modules` comes back on `npm install`. The tesseract data file and the deck images are local tooling and slides.

## How to test for dead code

Do this in order. Stop before deleting anything that fails a check.

### 1. Baseline

Already taken above. Record tracked bytes (`git ls-files`) separately from working-tree bytes. Only tracked files count as repo bloat.

### 2. Unused-export scan with an entrypoint allowlist

`tsc` already has `noUnusedLocals` and `noUnusedParameters`, but `tsconfig.json` only includes `src/`. The API is plain JavaScript, so unused exports there are invisible to the typechecker.

The repo is small enough that a manual export-vs-import pass is enough. A dedicated unused-code tool is optional, and only worth adding if that pass gets noisy.

Treat these as live entrypoints, not dead files:

- `api/check.js`, `api/explain.js`, `api/remedy.js`, `api/feedback.js` (Vercel functions; `scripts/dev-server.mjs` loads them with a dynamic `import`)
- `src/main.ts`
- `public/sw.js`
- `scripts/dev-server.mjs`, `scripts/e2e-check.mjs`

Anything exported and never imported from those, and never referenced in `tests/`, is a candidate.

### 3. Coverage, to separate "untested" from "unused"

Run:

```bash
node --test --experimental-test-coverage tests/
```

A module with zero coverage can still be live (`explain.js` is called from the UI). Coverage only ranks what to read next.

### 4. Confirm each candidate by hand

Search the symbol. Read the call site. Dynamic imports and string-built paths will not show up as a normal import.

`scripts/e2e-check.mjs` and `tests/contract.test.mjs` also point at `C:/Users/DELL/Documents/modus_decisions_gate/`. Those are external contracts, not dead files in this repo.

### 5. Gate every deletion

`npm test` and `npm run typecheck` must stay green. Behavior should not change.

Feature-flagged code stays. The OCR backstop in `api/_redact.js` (`tesseract.js`, `pngjs`) is off by default and still wired from `api/check.js`.

## Candidates confirmed and removed

These were confirmed unused by repository-wide search; only the symbols were removed.

- `REPORT_CHANNELS` in `api/_templates.js`. Nothing imports it. The report list is hardcoded in `renderReport()` in `src/main.ts` (1326 and PNP). The constant also lists NBI, which the UI does not. The UI is the live copy; the export has drifted.
- `_memSnapshot()` in `api/_store.js`. Exported and never called, including from tests.

## Leave these alone

- `api/explain.js` and `explainImages`. The result screen calls them.
- `CHAT_ARMS` in `api/_models.js`. Tests and `resolveModel` use it to reject chat-only arms.
- `@vercel/analytics`. `src/main.ts` calls `inject()`.
- `public/privacy.html`. The service worker precaches it. The in-app privacy screen is separate.
- `PRD.md`, `SPEC.md`, `JEV_INTEGRATION_HANDOFF.md`. They are larger than the API, and they are the product contract, not dead code.

One stale comment is worth fixing while reviewing: `vite.config.ts` still says the proxy target is `server.mjs`. The server is `scripts/dev-server.mjs`.

## Duplication, separate from deletion

`api/check.js` and `api/remedy.js` each own a copy of image-size checks and the retry/backoff loop. Folding that into one helper is a refactor, and it should be a separate change from deletion. The existing handler tests are the safety net for that refactor.

## Suggested order of work

Completed:

1. [x] Delete `REPORT_CHANNELS` and `_memSnapshot` after the grep check.
2. [x] Fix the `server.mjs` comment in `vite.config.ts`.
3. [x] Re-run `npm test`, `npm run typecheck`, and the coverage command.
4. [x] Reviewed the optional second pass; shared check/remedy helper extraction is not needed now and was not performed.

## Reviewer checklist

- [x] Agree that gitignored disk (`node_modules`, `eng.traineddata`, `.deck/`) is out of scope.
- [x] Agree `REPORT_CHANNELS` and `_memSnapshot` are safe to remove.
- [x] Agree `explain.js`, the OCR backstop, `CHAT_ARMS`, analytics, `privacy.html`, and the product docs stay.
- [x] Agree the check/remedy helper extraction is a follow-up, not part of the first deletion.
- [x] Confirm `npm test` and `npm run typecheck` are the required gates.
