<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Two-device E2E tests of partner sync with Maestro

- **Plan**: context/changes/e2e-partner-sync/plan.md
- **Scope**: All phases (1–4 of 4)
- **Date**: 2026-12-11
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 4 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | WARNING |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Success criteria evidence:
- `npm test` passed 121/121.
- `npx tsc --noEmit` and `npm run lint` passed. The one lint warning is in `src/i18n/index.ts`, which this branch doesn't touch.
- `cd backend && ./gradlew test` passed.
- `npm run e2e:sync` passed 26/26 twice in a row on 3a509dc. Since then only `context/` files have changed.

Checked clean:
- There is no PIN anywhere in the tree or in the branch history.
- Every child process gets its arguments as an array.
- dev-login is gated in four places: the backend `dev & !prod` profile, `__DEV__` in the app, the runner's local-URL guard, and the preflight probe.
- The data reset only touches the two fixed test accounts.
- Pruning stays inside `e2e-artifacts/e2e-*`.
- No "NOT Doing" boundary is crossed.

## Findings

### F1 — A failure turning airplane mode off aborts the run and loses its evidence

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/run-sync.ts:378-384
- **Detail**:
  - `deviceAction(..., step.after)` runs inside `finally` and is not wrapped in try/catch.
  - If `adb … airplane-mode disable` throws (device offline or timeout), the exception escapes `runSteps`.
  - `main` then exits with code 2. No summary table is printed, no artifacts are pruned, and the step's Maestro log (written at :392) is never saved.
  - `main`'s own `finally` still restores the network.
  - The report is lost for exactly the offline-scenario failures it is meant to explain.
- **Fix**: Wrap the after action in try/catch. On error, mark the step failed with "[e2e] after-action failed: …" appended to its output and continue, so the log, the summary and pruning still happen.
- **Decision**: FIXED — the after action is wrapped in try/catch; a failure fails the step and appends "[e2e] <action> failed: …" to its log.

### F2 — The plan does not record the Phase 4 adaptations

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence / Scope Discipline
- **Location**: context/changes/e2e-partner-sync/plan.md (Phase 4)
- **Detail**: Phase 3 had an adaptations note; Phase 4 doesn't. These changes are recorded only in the message of commit 3a509dc:
  - `use-partner.tsx`: `console.error` became `console.warn`, so the dev red-box no longer covers the offline scenario.
  - Add and edit flows wait for the note input to disappear before checking.
  - Edit flows tap the note input at `95%,50%`.
  - The contraction add flow taps Stop a second time when needed (BT-66).
  - The runner turns airplane mode off at start, restores it on SIGINT, and takes a screenshot before turning it off.
  - The CLAUDE.md "Commands" section was refreshed.

  Medicine-log will build on these flows, and the Phase 3 note says later work "follows" them.
- **Fix**: Add a short "Phase 4 adaptations" note under Phase 4 in plan.md, the same way as the Phase 3 note.
- **Decision**: FIXED — "Phase 4 adaptations" note added under Phase 4 in plan.md.

### F3 — Delete taps are not scoped to the run's row, and the row ids are unused

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Adherence
- **Location**: .maestro/{feeding,sleep,contraction}/delete.yaml:12-19; src/constants/test-ids.ts:17,25,33
- **Detail**:
  - The plan's Key Discoveries say delete taps must be scoped to the run's row.
  - The flows swipe from the note text and then tap the unscoped `<entity>-delete`. This is safe only while there is one entry per entity, which the flow comment admits.
  - `contraction-row`, `feeding-row` and `sleep-row` were added in Phase 2 "to scope swipes and edits". They are not in the Phase 2 contract, and no flow or script uses them.
- **Fix A ⭐ Recommended**: Record the one-entry-per-entity assumption in the plan's Phase 4 adaptations note and drop the unused row ids.
  - Strength: It is true today, because the dev-login reset and the delete steps guarantee a single entry. It removes ids that are never used. It needs no further E2E rerun beyond a quick check.
  - Tradeoff: A future scenario that leaves two rows of one entity would have to add scoping then.
  - Confidence: HIGH. `grep -- '-row' .maestro scripts/e2e` finds nothing.
  - Blind spot: medicine-log might want several doses in one scenario.
- **Fix B**: Scope the delete via the row id, using Maestro `childOf` or `containsDescendants` on `<entity>-row` with the note.
  - Strength: It meets the plan's intent and is ready for scenarios with several entries.
  - Tradeoff: The swipe action button may render outside the row element on iOS and Android. It needs a full E2E rerun of about 10 minutes on both platforms.
  - Confidence: MED. The hierarchy has not been checked on both platforms.
  - Blind spot: whether `childOf` matches the swipe-revealed button.
- **Decision**: FIXED via Fix A — one-entry assumption recorded in the Phase 4 adaptations note; `contraction-row`, `feeding-row`, `sleep-row` removed from the registry and the row components.

### F4 — The runner handles only SIGINT and doesn't kill the running Maestro process

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/run-sync.ts:445-448
- **Detail**:
  - SIGTERM or SIGHUP (closing the terminal, `kill`) exits without turning airplane mode off. This is partly covered because the next run turns it off at start.
  - A signal sent to the Node process alone leaves the Maestro JVM driving a device.
- **Fix**: Register the same handler for SIGTERM and SIGHUP, and kill the active Maestro child in it.
- **Decision**: FIXED — SIGINT/SIGTERM/SIGHUP share one handler that kills the active Maestro child and restores the network (exit 130/143/129).

### F5 — A failed dev login redirects home and could pass without state clearing

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/app/dev-login.tsx:41; .maestro/common/dev-login.yaml
- **Detail**:
  - When the sign-in fails, the screen calls `router.replace('/')`. The flow's only check is that `screen-contractions` becomes visible.
  - Every run clears app state today (`CLEAR=true`), so `/` lands on sign-in and the step fails correctly.
  - Reused without clearing, a failed dev login would pass on the previous account.
- **Fix**: On failure, stay on the screen and show an error text with a test id via `t()`. Navigate home only on success.
- **Decision**: FIXED — on failure dev-login stays on screen and shows `signIn.error.generic` with test id `dev-login-error`; it navigates home only on success.

### F6 — The Node version the runner needs is not pinned

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: package.json (`e2e:sync`)
- **Detail**: The runner relies on Node running `.ts` files directly, `.ts` import specifiers and `import.meta.dirname`. Node 20, and Node 22 before 22.18, fail with `ERR_UNKNOWN_FILE_EXTENSION`. The repo pins no Node version: there is no `engines` field and no mise entry.
- **Fix**: Add `"engines": { "node": ">=22.18" }` to package.json.
- **Decision**: FIXED — `"engines": { "node": ">=22.18" }` added to package.json.

### F7 — The drift guard hardcodes strengths 1–10

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/constants/test-ids.ts:49
- **Detail**: `ALL_TEST_IDS` builds the strength ids from a hardcoded 1–10 range. `STRENGTH_LEVELS` is defined locally in `contraction-details-fields.tsx:9`, so a range change would slip past the guard.
- **Fix**: Export `STRENGTH_LEVELS` from a shared constant and derive the strength ids from it.
- **Decision**: FIXED — `STRENGTH_LEVELS` moved to `src/components/contraction-strength.ts`; `ALL_TEST_IDS` derives strengths from it and sleep types from `SLEEP_TYPE_KEYS`.
