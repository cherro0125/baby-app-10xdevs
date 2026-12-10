<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Two-Device E2E Partner Sync

- **Plan**: context/changes/e2e-partner-sync/plan.md
- **Scope**: Phase 3 of 4 (commit a44cb73)
- **Date**: 2026-12-08
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 4 warnings, 5 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | WARNING |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | PASS |

Success criteria were re-run on the committed code:
- `npm test`: 116/116.
- `npx tsc --noEmit`: clean.
- `npm run lint`: no new warnings.
- The non-local guard exits 2 before any device is touched.
- `npm run e2e:sync -- --only feeding`: 10/10 (run e2e-1208-232436).
- The manual checks 3.6–3.8 were done with Maestro, and there is evidence for each:
  - 3.6: screenshots from run e2e-1208-220748;
  - 3.7: failed run e2e-1208-224240, with the backend stopped after step 05;
  - 3.8: cold-start run e2e-1208-230400.

Scope extras, all coherent and documented in the commit/Jira:
- flows: `dismiss-dialogs.yaml`, `hide-keyboard.yaml`;
- `scripts/e2e/package.json` (ESM);
- runner checks and options:
  - the Mac-IPv4 preflight;
  - `E2E_ANDROID_PIN` unlock and `E2E_ANDROID_SERIAL`;
  - the preference for a simulator with the app installed;
- `parseEnvFile`, `parseCliArgs` and `runsToPrune` in `lib.ts`.

## Findings

### F1 — Emulator PIN can leak into the console

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/run-sync.ts:230 (with :44-49, :288, :404)
- **Detail**:
  - `shell('input', 'text', pin)` runs through `execFileSync`. If it fails (device offline, timeout), Node's message is `Command failed: adb -s … shell input text <PIN>`.
  - That error is not caught in `unlockAndroid`, and `main()` prints `e.message` to stderr.
  - `process.env`, including `E2E_ANDROID_PIN`, is also passed to every Maestro child process.
  - No artifact file contains the PIN.
- **Fix**:
  - Wrap the PIN entry in try/catch and rethrow a fixed `PreflightError('Could not enter E2E_ANDROID_PIN on <serial>')`.
  - Drop `E2E_ANDROID_PIN` from the env given to Maestro.
- **Decision**: FIXED — PIN entry wrapped in try/catch with a PIN-free PreflightError; E2E_ANDROID_PIN removed from Maestro's env (`maestroEnv`).

### F2 — spawn has no 'error' handler, so a missing binary crashes the run

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/run-sync.ts:284-301 (Maestro), :244-248 (emulator)
- **Detail**:
  - Neither `spawn` attaches `child.on('error')`.
  - With a missing or non-executable binary (ENOENT/EACCES), Node raises an unhandled error event (reproduced on Node 25.8).
  - The Maestro promise then never resolves, so no summary or pruning runs, after both devices were already driven.
  - `resolveTools()` only checks that `mise where` returns a directory.
- **Fix**:
  - On the Maestro spawn, add `child.on('error')` that resolves `{ ok: false }` with the error.
  - On the emulator spawn, turn the error into a `PreflightError`.
  - Check that `bin/maestro` is executable in `resolveTools()` and that `EMULATOR` exists before spawning.
- **Decision**: FIXED — `error` handlers on both spawns (Maestro resolves `{ ok: false }`, emulator becomes a PreflightError); preflight checks `bin/maestro` is executable and the emulator binary exists.

### F3 — Pruning deletes the newest run after New Year

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/lib.ts:146-150 (with run-sync.ts:349-353, :397)
- **Detail**:
  - The run id `e2e-MMDD-HHMMSS` has no year, and `runsToPrune` sorts folder names as text.
  - From January, a new run sorts before the December ones. With 10 or more of them kept, the run that just printed `Artifacts: …` is deleted right away.
  - The comment "they sort by time" is wrong. This is about three weeks away.
  - Deletion still stays inside `e2e-artifacts/`.
- **Fix**:
  - Prune by folder modification time and never prune the current run id.
  - Update the comment and the test.
- **Decision**: FIXED — `runsToPrune` orders by mtime, never prunes the current run; tests cover the New Year case.

### F4 — assert-gone can pass before the screen has rendered

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: .maestro/common/assert-gone.yaml:5-9 (and assert-visible.yaml)
- **Detail**:
  - After `openLink ${ROUTE}`, the flow checks `notVisible` on the note right away.
  - If the target screen hasn't rendered yet (navigation, cold start, previous screen still shown), the note isn't visible and the check passes without proving the delete synced. That is a false pass.
  - The plan has the same gap. assert-visible is unaffected in outcome but would also benefit from a screen-loaded anchor.
- **Fix**:
  - Approach: pass the screen root id (`SCREEN_ID: screen-feeding`) to assert-visible/assert-gone and wait for it to be visible before the note check. Extend the drift guard to `*_ID:` env keys (see F6) so these ids stay checked.
  - Strength: the check is anchored to the right screen; the ids already exist (`TEST_IDS.screenFeeding`).
  - Tradeoff: one more parameter per assertion step in `scenarios.ts`. The list still loads from SQLite after the root renders, so a sub-second window remains. It is much smaller than "any other screen".
  - Confidence: MED. The root id is on the SafeAreaView of each log screen (`feeding-log.tsx:93`).
  - Blind spot: not measured how long rows take to appear after the root on a cold app.
- **Decision**: FIXED — assert-visible/assert-gone wait for `SCREEN_ID` (screen root) before the note check; scenarios pass `screen-feeding`.

### F5 — Flow details differ from the plan without an addendum

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: .maestro/feeding/add.yaml:11-14, .maestro/common/open-app.yaml:14-24, plan.md Phase 3
- **Detail**: These adaptations are coherent but appear only in the commit and Jira, not in the plan:
  - `feeding/add` taps start and stop back to back, with no ~2 s wait, so the feeding lasts 0 min;
  - `open-app` makes "Continue" required, with a 120 s wait when `CLEAR=true`, instead of optional;
  - note selectors use `(.*, )?${NOTE}`;
  - `edit` uses `eraseText: 40`;
  - the helper flows were added.

  Phase 4 and medicine-log build on these flows.
- **Fix**: Add a short "Phase 3 adaptations" note under Phase 3 in plan.md.
- **Decision**: FIXED — "Phase 3 adaptations" note added under Phase 3 in plan.md.

### F6 — Drift guard ignores ids passed through flow env

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/__tests__/test-ids.test.ts:22, .maestro/common/hide-keyboard.yaml:18
- **Detail**:
  - `SAVE_ID: feeding-save` (add/edit) is not an `id:` line, so the guard doesn't check it. `id: ${SAVE_ID}` is skipped on purpose.
  - Today `feeding-save` is covered only because the same flows also tap `id: feeding-save` directly. A flow that passes an id only through env would bypass the guard.
- **Fix**: Extend `FLOW_ID` to also match `<NAME>_ID: value` keys.
- **Decision**: FIXED — drift guard also checks `<NAME>_ID:` env values (verified with a probe flow).

### F7 — Lock-screen check treats an adb error as unlocked

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/run-sync.ts:203-206, :233
- **Detail**: `keyguardShowing` returns `false` when `dumpsys window` fails. The early return and the PIN wait loop then treat an adb failure as "unlocked", and Maestro fails later with a confusing error.
- **Fix**: Throw a `PreflightError` when `dumpsys window` fails, instead of returning `false`.
- **Decision**: FIXED — `keyguardShowing` throws a PreflightError when the lock state can't be read.

### F8 — Note regex assumes notes contain no regex characters

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: .maestro/common/assert-*.yaml, .maestro/feeding/*.yaml; scripts/e2e/scenarios.ts
- **Detail**:
  - `"(.*, )?${NOTE}"` puts the note into a full-match regex as-is.
  - That is safe for `e2e-MMDD-HHMMSS-<entity>[-edited]`.
  - A future note with `.`, `+`, `(` or `?` would silently match the wrong text or nothing.
- **Fix**: In `lib.test.ts`, assert that every note in the scenarios matches `^[a-z0-9-]+$`.
- **Decision**: FIXED — unit test pins scenario notes to `^[a-z0-9-]+$` and checks SCREEN_ID values exist in TEST_IDS.

### F9 — The guard checks the runner's URL, not the one bundled into the app

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/e2e/run-sync.ts:64-72, :365-371
- **Detail**:
  - The guard reads the URL from `process.env`, then `.env.local`.
  - The app uses the URL Metro bundled at start. Expo also loads `.env.development(.local)` and `.env`, so a Metro started with a different URL would not be caught.
  - URL parsing itself is sound: WHATWG parsing handles the userinfo/host tricks, and the Mac-IP check and the backend's `dev & !prod` profile add defence in depth.
- **Fix**: Document in the runner header (and in Phase 4's CLAUDE.md section) that Metro must be started with the same `.env.local`. Restart Metro after changing it.
- **Decision**: FIXED — runner header documents that Metro must run with the same .env.local (carry into Phase 4 CLAUDE.md section).
