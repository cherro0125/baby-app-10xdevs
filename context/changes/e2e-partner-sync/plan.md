# Two-Device E2E Partner Sync Implementation Plan

## Overview

Add repeatable end-to-end tests of partner sync that run on two devices at once: the iPhone 17 simulator (test account A) and the `BabyTrack_API_35` Android emulator (test account B). One command, `npm run e2e:sync`, does the whole run:
- it boots and prepares both devices;
- it signs both in with a dev-only test login;
- it runs create / edit / delete scenarios for feedings, sleeps and contractions across the two devices, plus one offline scenario;
- it reports every step with screenshots.

Each phase of later changes (starting with `medicine-log`) can then be checked against real two-device sync without manual clicking.

## Current State Analysis

- **No E2E or UI automation in the repo.** There are no `testID` or `accessibilityLabel` props in `src/`, no `.maestro/` and no app CI. The only workflow is `backend-deploy.yml`. Maestro 2.13.0 is installed via mise (not activated globally) and was used by hand against both devices.
- **Language:** the iOS simulator UI is in Polish, the emulator in English. Text selectors would differ per device. User-entered notes are not translated, and an entry's UUID is the same on both devices after sync.
- **Auth:**
  - `POST /api/auth/google` verifies a Google ID token, upserts the user by `googleSub` and returns `{ token, user }` (`backend/.../auth/AuthController.kt:30-42`).
  - `/api/auth/**` is `permitAll` (`config/SecurityConfig.kt:24`), so any new endpoint there is public.
  - The app stores the JWT and user in SecureStore (`src/auth/session-provider.tsx:91-107`).
  - The root `Stack` switches between `(app)` and `sign-in` with `Stack.Protected` (`src/app/_layout.tsx`).
  - The local backend runs with `--spring.profiles.active=dev`.
- **Partners:**
  - A link is one `PartnerLink(userAId < userBId)` row (`partner/PartnerService.kt:50-75`).
  - `unlink` deletes the user's links and pending invites (`:92-95`).
- **Sync:** each entity polls every 5 s while a partner is linked (`src/sync/use-entity-sync.ts`), so a change reaches the other device in about 5–10 s.
- **Devices:**
  - Metro is at `http://192.168.1.22:8081` from the simulator and `http://10.0.2.2:8081` from the emulator.
  - The dev client is opened with `babytrack://expo-development-client/?url=<metro>`.
  - After a fresh install the dev menu intro ("Continue") appears; its UI is English on both platforms.
- **Scripts and tests:**
  - Node 25 runs `.ts` directly.
  - `expo/tsconfig.base` has `noEmit: true`, so `allowImportingTsExtensions` can be enabled.
  - `tsconfig.json` includes `**/*.ts` with `types: ["jest"]`, so Node files need `/// <reference types="node" />` (pattern: `src/__tests__/no-hardcoded-strings.test.ts:1-2`).
  - Jest `testMatch` is `**/__tests__/**/*.test.[jt]s?(x)`.
- **Backend test pattern:** `AuthControllerTest` (`@SpringBootTest` + Testcontainers) and `InsertIfAbsentRepositoryTest` (`@DataJpaTest`).

## Desired End State

- `npm run e2e:sync` on the Mac, with Metro and the dev backend running:
  1. checks the environment and refuses to run unless the app's API URL is local;
  2. boots the iPhone 17 simulator and the `BabyTrack_API_35` emulator if needed;
  3. clears the app on both and opens it on Metro;
  4. signs in test account A on iOS and B on Android, linked, with their server data reset;
  5. runs the scenarios:
     - **Feeding:** add on iOS → visible on Android; edit the note on Android → visible on iOS; delete on iOS → gone on Android.
     - **Sleep:** the same steps, starting on Android.
     - **Contraction:** the same steps, starting on iOS.
     - **Offline:** Android in airplane mode logs a feeding; after reconnecting it appears on iOS; then it is deleted.
  6. prints a PASS/FAIL table, saves screenshots of both devices after every check and on failure to `e2e-artifacts/<run>/`, and exits non-zero on any failure.
- Test login exists only in the backend `dev` profile and in `__DEV__` app builds. Real accounts and their data are never touched by the tests.
- `CLAUDE.md` documents the command and prerequisites. `lessons.md` records the rule that plans touching sync or entry UI run `npm run e2e:sync` as an automated success criterion.
- `npm test`, `npx tsc --noEmit`, `npm run lint` and `cd backend && ./gradlew test` pass.

### Key Discoveries:

- A sixth tab would crash Android, but this change adds no tab. Navigation between screens uses deep links (`babytrack://feeding-log`, `babytrack://sleep-log`, `babytrack:///`), which don't depend on tab labels or language.
- **Duplicate testIDs.** RNGH `Swipeable` renders every row's right actions, so a row-level `testID` such as the delete button is duplicated across rows. Scenarios must scope taps to the row containing the run's note (Maestro `childOf` / `containsDescendants`, or swipe from the note text and tap the visible action).
- iOS keeps SecureStore (keychain) entries across `clearState`. That is harmless because the run always signs in through `dev-login`, which replaces the session.
- Airplane mode on the emulator (`adb shell cmd connectivity airplane-mode enable|disable`) also cuts Metro (`10.0.2.2`). The JS bundle is already loaded, so the app keeps running, but the dev client may show a disconnect banner.
- Lessons:
  - every user-visible string goes through `t()` with EN + PL keys (the dev-login screen's loading text included);
  - navigation uses typed routes.

## What We're NOT Doing

- CI for the mobile E2E (needs macOS runners and a backend in CI). The dev login keeps that door open.
- Real Google sign-in in tests, or mocking the Google native module.
- Unlink / relink, crash-recovery and language-switch scenarios.
- Medicine scenarios. `medicine-log` adds them in its Phase 4 and extends the dev-login reset to `medicine_doses` in its Phase 1.
- Running against any non-local backend by default. It needs an explicit `--allow-non-local` flag.
- Retries of failed scenarios. Waits are generous instead, and every failure is reported.
- Physical-phone automation (the Pixel or the Samsung).

## Implementation Approach

The test login comes first (Phase 1), because everything else assumes both devices can be signed in and linked from a clean state without a human. Then the UI gets stable identifiers (Phase 2), with no behaviour change, guarded by a Jest test that every Maestro `id:` exists. Then the runner is built and proven end to end on one entity, feedings (Phase 3). Finally the remaining entities, the offline scenario and the workflow docs are added (Phase 4).

## Critical Implementation Details

- **Dev-login security.**
  - `DevAuthController` and `DevLoginService` carry `@Profile("dev")`, so the bean doesn't exist in any other profile and the URL falls through to 404.
  - A backend test without the `dev` profile asserts that 404.
  - The endpoint creates or modifies only the two fixed test users (`googleSub` `e2e-test-a` / `e2e-test-b`), and removes any partner link between a test account and another user. `reset` deletes data only for those two ids.
  - In the app, `devSignIn` throws unless `__DEV__`, and the `dev-login` screen redirects to `/` when `!__DEV__`.
- **Orchestration contract.** Maestro runs one flow on one device per invocation. The runner calls it per step: `maestro --device <id> test <flow> -e NOTE=… -e METRO_URL=… …`. Each step either acts (add / edit / delete) or asserts (`extendedWaitUntil` visible / notVisible on the run's note, timeout 20 s, offline 30 s). Steps run strictly in order: the assertion on device B starts only after the action on device A has returned.
- **Run id and notes.** Every run generates an id (e.g. `e2e-20261208-1530`). Each scenario's note is `<runId>-<entity>`, and an edit appends `-edited`. Assertions match the exact note text, so a stale entry from another run can never satisfy a check.

## Phase 1: Dev-only test login

### Overview

A backend endpoint (dev profile only) that signs in fixed test account A or B, links them, and optionally resets their data. Plus an app deep link (dev builds only) that uses it.

### Changes Required:

#### 1. Backend endpoint

**Files**: `backend/src/main/kotlin/com/babytrack/devauth/DevAuthController.kt`, `backend/src/main/kotlin/com/babytrack/devauth/DevLoginService.kt` (new), `backend/src/main/kotlin/com/babytrack/{feeding,sleep,contraction}/*Repository.kt`

**Intent**: Give E2E runs a password-less login for two dedicated, pre-linked test users, available only in the `dev` profile.

**Contract**:
- **Endpoint:** `POST /api/auth/dev-login`, body `DevLoginRequest(@Pattern(regexp = "A|B") account: String, reset: Boolean = false)`. It responds 200 with the existing `AuthResponse(token, user)`.
- **Both classes** are annotated `@Profile("dev")`.
- **`DevLoginService.login(account, reset)`, in one transaction:**
  1. Upserts users A and B:
     - `googleSub` `e2e-test-a` / `e2e-test-b`;
     - email `e2e-a@babytrack.test` / `e2e-b@babytrack.test`;
     - display name `E2E A` / `E2E B`.
  2. Unlinks a test user that is linked to anyone else.
  3. Ensures one `PartnerLink` between A and B, with ids ordered as in `acceptInvite`.
  4. With `reset`, deletes all feedings, sleeps and contractions of A and B, and their pending invites.
  5. Issues the JWT for the requested account with `JwtService.issue`.
- **Repositories** gain `deleteByUserIdIn(ids)` (derived delete), used only by the service.

#### 2. Backend tests

**Files**: `backend/src/test/kotlin/com/babytrack/devauth/DevAuthControllerTest.kt`, `backend/src/test/kotlin/com/babytrack/devauth/DevAuthAbsentTest.kt` (new)

**Intent**: Prove the endpoint works in dev and does not exist elsewhere.

**Contract**:
- **`DevAuthControllerTest`** (`@SpringBootTest` + Testcontainers + `@ActiveProfiles("dev")`, as `AuthControllerTest`):
  - the token for A authorises `GET /api/feedings/shared`;
  - repeated logins return the same user id;
  - A's partner is B;
  - `reset` deletes A's and B's entries but not those of a third, real user;
  - an account other than A/B → 400.
- **`DevAuthAbsentTest`** (same setup without the dev profile): `POST /api/auth/dev-login` → 404.

#### 3. App: dev sign-in

**Files**: `src/auth/session-provider.tsx`, `src/app/dev-login.tsx` (new), `src/app/_layout.tsx`

**Intent**: Let a deep link sign the app into a test account on dev builds.

**Contract**:
- **`SessionProvider`:**
  - The session-storing part of `signIn` is extracted into one internal function.
  - `devSignIn(account: 'A' | 'B', reset?: boolean)` is added to the context. It throws unless `__DEV__`, posts to `/api/auth/dev-login`, stores the session like `signIn`, and throws on a non-OK response.
- **`src/app/dev-login.tsx`:**
  - It reads `account` and `reset` via `useLocalSearchParams`.
  - When `!__DEV__` or the account is invalid, it redirects to `/`.
  - Otherwise it awaits `devSignIn` and replaces to `/`.
  - It renders `t('common.loading')` meanwhile, and logs errors with a `[DevLogin]` prefix.
- **`_layout.tsx`:** `<Stack.Screen name="dev-login" options={{ headerShown: false }} />` sits outside both `Stack.Protected` guards.
- **Typed routes:** Metro must regenerate typed routes before `npx tsc --noEmit`.

### Success Criteria:

#### Automated Verification:

- Backend tests pass, including the dev-login tests: `cd backend && ./gradlew test`
- Jest passes, including the hardcoded-string guard: `npm test`
- Type checking passes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`

#### Manual Verification:

- `curl -X POST …/api/auth/dev-login -d '{"account":"A","reset":true}'` against the dev backend returns a token for "E2E A"; the same call against a backend started without the dev profile returns 404
- Opening `babytrack://dev-login?account=A` on the iOS simulator and `?account=B` on the emulator signs each into its test account; an entry added on one appears on the other within ~10 s
- Signing out afterwards and signing in with Google still works on one device

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Stable UI identifiers

### Overview

Give every control the scenarios touch a `testID` from one registry, with no behaviour or layout change.

### Changes Required:

#### 1. Registry

**File**: `src/constants/test-ids.ts` (new)

**Intent**: One source of truth for E2E identifiers, shared by components and checked against the flows.

**Contract**:
- `export const TEST_IDS = { … } as const`, with kebab-case values named `<area>-<element>`:
  - screen roots: `screen-contractions`, `screen-feeding`, `screen-sleep`;
  - per entity `contraction|feeding|sleep`: `-start`, `-stop`, `-note-input`, `-save`, `-delete`, `-delete-confirm`;
  - `contraction-strength-<n>`, `sleep-type-<nap|night|other>`;
  - `sign-in-google`.
- Components import the registry; flows use the literal values.

#### 2. Components

**Files**:
- `src/app/(app)/index.tsx`, `feeding-log.tsx`, `sleep-log.tsx`;
- `src/components/{contraction,feeding,sleep}-timer.tsx`;
- `contraction-details-fields.tsx`, `feeding-details-fields.tsx`, `sleep-details-fields.tsx`;
- `feeding-completion-sheet.tsx`, `sleep-completion-sheet.tsx`;
- `contraction-edit-sheet.tsx`, `feeding-edit-sheet.tsx`, `sleep-edit-sheet.tsx`;
- `contraction-row.tsx`, `feeding-row.tsx`, `sleep-row.tsx`;
- `src/app/sign-in.tsx`.

**Intent**: Attach the registry ids to the existing elements.

**Contract**:
- Screen roots get the screen ids.
- Start / stop buttons, note inputs (shared by completion and edit sheets) and Save buttons in completion and edit sheets get their ids. Only one sheet is visible at a time.
- Each row's delete action and confirm button get their ids. They repeat across rows (see Key Discoveries).
- Strength and type segments get their ids.
- `sign-in.tsx`'s button gets `sign-in-google`.
- No other prop changes.

#### 3. Drift guard

**File**: `src/__tests__/test-ids.test.ts` (new)

**Intent**: Fail fast when a flow references an id the app no longer has.

**Contract**: The test reads every `.maestro/**/*.yaml`, collects the `id: "<value>"` selectors, and asserts each one is a value of `TEST_IDS`. It passes trivially until flows exist. It also asserts that every `TEST_IDS` value is unique.

### Success Criteria:

#### Automated Verification:

- Jest passes, including the drift guard: `npm test`
- Type checking passes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`
- Every registry value is used in `src/`: a check in the drift-guard test

#### Manual Verification:

- The app looks and behaves exactly as before on the iOS simulator and the emulator (log, edit and delete one entry of each type)
- `maestro --device <id> hierarchy` shows the new ids on both platforms (spot-check the feeding start button and a row's delete action)

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: Runner and the feeding scenario

### Overview

Build the two-device runner with its preflight, guard, device preparation and reporting, and prove it with the feeding create / edit / delete scenario.

### Changes Required:

#### 1. Maestro flows

**Files**: `.maestro/common/open-app.yaml`, `.maestro/common/dev-login.yaml`, `.maestro/common/assert-visible.yaml`, `.maestro/common/assert-gone.yaml`, `.maestro/feeding/add.yaml`, `.maestro/feeding/edit.yaml`, `.maestro/feeding/delete.yaml` (new)

**Intent**: Small single-device flows that the runner composes into cross-device scenarios.

**Contract**: All flows use `appId: com.dominik.babytrack` and take their parameters from `-e`.
- **`open-app`:** `clearState` when `CLEAR=true`; `openLink` with the dev-client URL for `${METRO_URL}`; tap "Continue" and close the dev menu when they are shown (`optional: true`).
- **`dev-login`:** `openLink babytrack://dev-login?account=${ACCOUNT}&reset=${RESET}`, then wait for `id: screen-contractions`.
- **`assert-visible` / `assert-gone`:** `openLink ${ROUTE}`, then `extendedWaitUntil` visible / notVisible on text `${NOTE}` with timeout `${TIMEOUT_MS}`.
- **`feeding/add`:**
  1. open `babytrack://feeding-log`;
  2. tap `feeding-start`, wait about 2 s, tap `feeding-stop`;
  3. type `${NOTE}` in `feeding-note-input` and tap `feeding-save`;
  4. assert the note is visible.
- **`feeding/edit`:** tap the row text `${NOTE}`, clear `feeding-note-input`, type `${NEW_NOTE}`, tap `feeding-save`, and assert `${NEW_NOTE}` is visible.
- **`feeding/delete`:** swipe left on `${NOTE}`, tap the delete action of that row and then `feeding-delete-confirm`, and assert `${NOTE}` is gone.

#### 2. Runner

**Files**: `scripts/e2e/run-sync.ts` (entry), `scripts/e2e/lib.ts`, `scripts/e2e/scenarios.ts`, `scripts/e2e/__tests__/lib.test.ts` (new), `tsconfig.json`, `package.json`, `.gitignore`

**Intent**: One command that prepares both devices and runs the scenarios step by step with evidence.

**Contract**:
- **`package.json`:** `"e2e:sync": "node scripts/e2e/run-sync.ts"`.
- **`tsconfig.json`:** `"allowImportingTsExtensions": true`, so the Node entry can import `./lib.ts`.
- **`.gitignore`:** `e2e-artifacts/`.
- **`lib.ts` (pure, unit-tested):**
  - `isLocalApiUrl(url)` is true for `localhost`, `127.0.0.1`, `10.0.2.2` and private ranges (`10/8`, `172.16/12`, `192.168/16`), and false otherwise.
  - `makeRunId(now)` returns the run id.
  - `metroUrlFor(platform, host)` gives `http://<host>:8081` for iOS and `http://10.0.2.2:8081` for Android.
  - `maestroArgs(step)` builds the CLI arguments.
  - `summarize(results)` renders the PASS/FAIL table.
- **`scenarios.ts`:** scenarios as data, as an ordered list of `{ device: 'ios' | 'android', flow, env }`. The feeding scenario is: add iOS → visible Android → edit Android → visible iOS → delete iOS → gone Android.
- **`run-sync.ts`:**
  1. **Preflight**, each failing with a clear message:
     - `.env.local` `EXPO_PUBLIC_API_URL` passes `isLocalApiUrl` unless `--allow-non-local` is given;
     - Metro answers `/status`;
     - the backend answers `/actuator/health`;
     - `dev-login` doesn't return 404 (otherwise: "start the backend with the dev profile");
     - Maestro and Java 17 resolve via `mise where`.
  2. **Devices:**
     - the iOS simulator is chosen by `E2E_IOS_UDID`, or else the booted or first "iPhone 17", and booted with `simctl` if needed;
     - the Android emulator is `E2E_ANDROID_AVD` (default `BabyTrack_API_35`), started headless if `adb devices` has no emulator; the runner waits for `sys.boot_completed` and turns off adb install verification;
     - the runner fails if the app isn't installed and names the install command.
  3. **Sign-in:** `open-app` with `CLEAR=true` on both, `dev-login` A with `reset=true` on iOS, then B on Android.
  4. **Scenarios:** the steps of each scenario run in order. After every assert step and on any failure, both devices are screenshotted (`simctl io … screenshot`, `adb exec-out screencap -p`) into `e2e-artifacts/<runId>/`.
  5. **End:** the summary is printed, the artifacts are pruned to the last 10 runs, and the exit code is 1 on any failure.
  - `--only <scenario>` runs a single scenario.
- **Tests (`lib.test.ts`):**
  - `isLocalApiUrl` for each private range, a Cloud Run URL and garbage input;
  - the run-id format;
  - the Metro URL per platform;
  - `maestroArgs` quoting;
  - the summary of mixed results.

### Success Criteria:

#### Automated Verification:

- Jest passes, including the runner unit tests and the drift guard (now checking real flows): `npm test`
- Type checking passes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`
- The feeding scenario passes end to end: `npm run e2e:sync -- --only feeding`
- The guard refuses a non-local URL: `EXPO_PUBLIC_API_URL=https://example.run.app npm run e2e:sync -- --only feeding` exits non-zero before touching any device

#### Manual Verification:

- The screenshots in `e2e-artifacts/<run>/` show the feeding on both devices at each check, signed in as E2E A / E2E B
- Breaking sync on purpose (stop the backend mid-run) makes the run fail at the next check with screenshots and a clear summary
- Starting with both devices shut down works: the runner boots them and completes

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

#### Phase 3 adaptations (found while implementing; Phase 4 and later flows follow them)

- **Note selectors** are `"(.*, )?${NOTE}"`. iOS merges a row's texts into one label (`"22:09, 0 min, <note>"`), and the full-match regex still keeps `NOTE` apart from `NOTE-edited`. Notes therefore stay `[a-z0-9-]` (unit-tested).
- **Assertions wait for the screen root** (`SCREEN_ID`, e.g. `screen-feeding`) before checking the note, so `assert-gone` can't pass while another screen is shown.
- **Helper flows:**
  - `common/dismiss-dialogs.yaml` closes iOS's "open in app?" prompt.
  - `common/hide-keyboard.yaml` (`SAVE_ID`): on iOS it taps the top edge; on Android it presses Back only when Save is hidden. The Android soft keyboard covers the sheet: app bug BT-70.
- **`open-app` with `CLEAR=true`** waits up to 120 s for the dev-client "Continue" (required, not optional), then closes the dev menu. A cold Metro or emulator loads slowly.
- **`add` taps start and stop back to back.** A 0-min entry is valid and saves time. **`edit`** clears the note with `eraseText: 40`, since run notes are under 40 characters.
- **Run id** is `e2e-MMDD-HHMMSS`, kept short for the 40-character limit. Artifacts are pruned by modification time, and the current run is never pruned.
- **Runner extras:**
  - preflight checks that the API host is this Mac's current IPv4 address;
  - the iOS simulator with the app installed is preferred, since there are two "iPhone 17" sims;
  - `E2E_ANDROID_SERIAL` selects an emulator;
  - `E2E_ANDROID_PIN` unlocks a PIN-locked emulator after a cold boot. It comes from the environment only and is never written to the repo or passed to Maestro.

---

## Phase 4: All scenarios and workflow

### Overview

Add sleep, contraction and offline scenarios, and make the run part of the planning and implementation workflow.

### Changes Required:

#### 1. Flows and scenarios

**Files**: `.maestro/sleep/{add,edit,delete}.yaml`, `.maestro/contraction/{add,edit,delete}.yaml`, `.maestro/common/airplane.yaml` (if a flow-level toggle is needed), `scripts/e2e/scenarios.ts`, `scripts/e2e/run-sync.ts`

**Intent**: Cover every synced entity in both directions, and the local-first guarantee.

**Contract**:
- **`sleep/add`:** start, stop, pick `sleep-type-night`, type the note, save.
- **`contraction/add`:** start; while running pick `contraction-strength-5` and type the note; stop.
- **Edit and delete** mirror the feeding flows with the entity's ids.
- **Scenarios:**
  - `sleep`: add Android → visible iOS → edit iOS → visible Android → delete Android → gone iOS;
  - `contraction`: add iOS → visible Android → edit Android → visible iOS → delete iOS → gone Android;
  - `offline`:
    1. the runner enables airplane mode on Android (`adb shell cmd connectivity airplane-mode enable`);
    2. Android runs `feeding/add`;
    3. the runner disables airplane mode;
    4. the note must become visible on iOS within 30 s;
    5. Android deletes it, and it must be gone on iOS.
  - The runner always disables airplane mode in a `finally`, even when a step fails.
- **Default run order:** feeding, sleep, contraction, offline.

#### 2. Workflow docs

**Files**: `CLAUDE.md`, `context/foundation/lessons.md`

**Intent**: Make the run discoverable and part of every sync- or entry-UI change.

**Contract**:
- `CLAUDE.md` gets a "Commands" entry for `npm run e2e:sync` (with `--only`) and a short "E2E" section:
  - prerequisites: Metro, dev backend, the two devices with the app installed, Maestro via mise;
  - what the run does, and where the artifacts go;
  - that it uses the test accounts, not real ones.
- `lessons.md` gets a rule: plans that touch sync, entry screens or partner behaviour list `npm run e2e:sync` under Automated Verification, and new entities add their scenarios.

### Success Criteria:

#### Automated Verification:

- Jest passes: `npm test`
- Type checking passes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`
- The full run passes twice in a row from a clean start: `npm run e2e:sync`

#### Manual Verification:

- The screenshots of each scenario show the right entry type and note on both devices (sleep badge NIGHT, contraction strength 5)
- During the offline scenario the emulator is in airplane mode at the add step and back online afterwards; airplane mode is off after a deliberately failed run too
- `CLAUDE.md` and `lessons.md` read correctly

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

#### Phase 4 adaptations (found while implementing; later flows follow them)

- **Add and edit wait for the sheet to close** (`notVisible: <entity>-note-input`) before asserting the note, so the check can't match the text still in the input.
- **Edit taps the note input at `point: "95%,50%"`** before `eraseText`, so the cursor sits at the end of the text on Android.
- **Contraction add taps Stop a second time** after `waitForAnimationToEnd` if it is still visible: on iOS the first tap with the keyboard open only dismisses it (BT-66).
- **Delete taps are not row-scoped.** Each flow swipes from the run's note and taps `<entity>-delete`. This relies on one entry per entity at a time, which the dev-login reset and the scenario order guarantee. A scenario that leaves two rows of one entity must scope the tap first. The unused `*-row` ids were removed.
- **`usePartner` logs a failed status fetch with `console.warn`**, not `console.error`. When offline, the dev build's full-screen red box otherwise covered the app during the offline scenario.
- **Runner hardening:**
  - airplane mode is turned off at the start of every run;
  - SIGINT, SIGTERM and SIGHUP stop the running Maestro and restore the network;
  - a `before-airplane-off` screenshot is taken;
  - a failing after-action fails its step instead of aborting the run.
- **dev-login stays on screen with `dev-login-error`** when sign-in fails, instead of going home.
- **CLAUDE.md Commands** also list `npm test` and `npx tsc --noEmit`, replacing the stale "no test runner" line.
- **The runner needs Node ≥ 22.18** (it runs `.ts` directly). This is pinned in `package.json` `engines`.

---

## Testing Strategy

### Unit Tests:

- **Backend:**
  - dev-login in dev: token, idempotent users, link, reset scope, account validation;
  - absent outside dev (404).
- **Jest:**
  - the runner's pure helpers (local-URL guard, run id, Metro URL, args, summary);
  - the `TEST_IDS` drift guard against `.maestro/` (ids exist, are unique and are used);
  - the existing guards (key parity, hardcoded strings).

### Integration Tests:

- The E2E run itself: four cross-device scenarios on the simulator and the emulator, against the local dev backend.

### Manual Testing Steps:

1. Run `npm run e2e:sync` with both devices shut down. It boots them, passes, and leaves screenshots.
2. Stop the backend during a run. The run fails at the next check with screenshots of both devices.
3. Point `.env.local` at a non-local URL. The run refuses before touching any device.
4. Afterwards, sign out on one device and sign in with Google. The real login still works, and the real accounts show none of the E2E notes.

## Performance Considerations

- **Run time:** each check waits up to 20 s (offline 30 s). A full run of about 24 steps should take about 5–8 minutes, mostly Maestro start-up and sync polling.
- **Emulator:** the first boot after creation is slow (5+ minutes). Later boots are faster.
- **Load:** the runner doesn't run devices in parallel, so the Mac load stays as in manual use.

## Migration Notes

- **Backend:** no schema change. The test users and their link are created on first use in the dev database only.
- **Devices:** the simulator and the emulator are now signed in to the test accounts. Real-account sessions on them are replaced, while real phones are unaffected.
- **After this change merges:**
  - rebase `feat/medicine-log` onto `main`;
  - update its plan: Phase 1 extends the dev-login reset to `medicine_doses`; Phase 2 adds `npm run e2e:sync` as a regression criterion; Phase 4 adds the medicine scenario and its `TEST_IDS`;
  - when its Phase 3 moves the Partner screen into Settings, nothing here changes, because the runner never opens the partner screen.

## References

- Change notes: `context/changes/e2e-partner-sync/change.md`
- Auth: `backend/src/main/kotlin/com/babytrack/auth/AuthController.kt`, `config/SecurityConfig.kt`, `src/auth/session-provider.tsx`, `src/app/_layout.tsx`
- Partners: `backend/src/main/kotlin/com/babytrack/partner/PartnerService.kt`
- Sync engine: `src/sync/use-entity-sync.ts`, `src/sync/entity-sync.ts`
- Backend test patterns: `backend/src/test/kotlin/com/babytrack/auth/AuthControllerTest.kt`, `InsertIfAbsentRepositoryTest.kt`
- Device setup: iPhone 17 simulator and `BabyTrack_API_35` emulator (Android 35, Google Play, 4 GB), Maestro 2.13.0 via mise

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Dev-only test login

#### Automated

- [x] 1.1 Backend tests pass, including the dev-login tests: `cd backend && ./gradlew test` — 860a919
- [x] 1.2 Jest passes, including the hardcoded-string guard: `npm test` — 860a919
- [x] 1.3 Type checking passes: `npx tsc --noEmit` — 860a919
- [x] 1.4 Lint passes with no new warnings: `npm run lint` — 860a919

#### Manual

- [x] 1.5 curl dev-login returns a token for E2E A in dev; a non-dev backend returns 404 — 860a919
- [x] 1.6 dev-login links sign the simulator into A and the emulator into B; an entry syncs between them — 860a919
- [x] 1.7 Google sign-out and sign-in still work on one device — 860a919

### Phase 2: Stable UI identifiers

#### Automated

- [x] 2.1 Jest passes, including the drift guard: `npm test` — 05ce98a
- [x] 2.2 Type checking passes: `npx tsc --noEmit` — 05ce98a
- [x] 2.3 Lint passes with no new warnings: `npm run lint` — 05ce98a
- [x] 2.4 Every registry value is used in src/ — 05ce98a

#### Manual

- [x] 2.5 App looks and behaves as before on both devices — 05ce98a
- [x] 2.6 Maestro hierarchy shows the new ids on both platforms — 05ce98a

### Phase 3: Runner and the feeding scenario

#### Automated

- [x] 3.1 Jest passes, including the runner unit tests and the drift guard: `npm test` — a44cb73
- [x] 3.2 Type checking passes: `npx tsc --noEmit` — a44cb73
- [x] 3.3 Lint passes with no new warnings: `npm run lint` — a44cb73
- [x] 3.4 The feeding scenario passes end to end: `npm run e2e:sync -- --only feeding` — a44cb73
- [x] 3.5 The guard refuses a non-local URL before touching any device — a44cb73

#### Manual

- [x] 3.6 Screenshots show the feeding on both devices at each check, as E2E A / E2E B — a44cb73
- [x] 3.7 Stopping the backend mid-run fails at the next check with screenshots and a clear summary — a44cb73
- [x] 3.8 Starting with both devices shut down works — a44cb73

### Phase 4: All scenarios and workflow

#### Automated

- [x] 4.1 Jest passes: `npm test` — 6fa861f
- [x] 4.2 Type checking passes: `npx tsc --noEmit` — 6fa861f
- [x] 4.3 Lint passes with no new warnings: `npm run lint` — 6fa861f
- [x] 4.4 The full run passes twice in a row from a clean start: `npm run e2e:sync` — 6fa861f

#### Manual

- [x] 4.5 Screenshots show the right entry type and note on both devices for each scenario — 6fa861f
- [x] 4.6 Airplane mode is on at the offline add step and off afterwards, also after a failed run — 6fa861f
- [x] 4.7 CLAUDE.md and lessons.md read correctly — 6fa861f
