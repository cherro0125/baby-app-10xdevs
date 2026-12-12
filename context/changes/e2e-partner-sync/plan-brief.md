# Two-Device E2E Partner Sync — Plan Brief

> Full plan: `context/changes/e2e-partner-sync/plan.md`

## What & Why

BabyTrack's core promise is that the partner sees each entry within seconds. Today the only proof is manual clicking on two devices. This change adds repeatable E2E tests: one command drives the iPhone 17 simulator and the Android 35 emulator as two linked partners through create, edit and delete for every synced entity, plus offline. Later changes, starting with `medicine-log`, can then be checked against real two-device sync automatically.

## Starting Point

There is no UI automation: no `testID`s and no flows. Login is Google-only, so tests would need real accounts. Maestro is installed, and both devices work when driven by hand. The local backend runs with the `dev` profile, `/api/auth/**` is public, and sync polls every 5 s.

## Desired End State

`npm run e2e:sync`:
1. checks the environment and refuses anything but a local backend;
2. boots and clears both devices;
3. signs in dev-only test accounts A and B, linked, with their data reset;
4. runs the feeding, sleep, contraction and offline scenarios across the two devices;
5. reports PASS/FAIL with screenshots of both devices.

Real accounts are never touched.

## Key Decisions Made

| Decision | Choice | Why |
| --- | --- | --- |
| Where it runs | Locally on the Mac | No CI cost; works now. The dev login keeps CI possible later |
| Accounts | Dev-only test login (`/api/auth/dev-login`, `@Profile("dev")`), test users A/B auto-linked | Clean, repeatable starts on separate accounts, with no manual Google login |
| Security | Endpoint only in the dev profile (a test asserts 404 elsewhere); app path only under `__DEV__`; runner refuses non-local backends unless `--allow-non-local` | A password-less login must never reach production |
| Selectors | `testID` registry + the unique note per run | iOS is Polish and Android English; notes and ids are the same on both devices |
| Data | `reset` on login + `clearState` on the app; scenarios still delete what they create | Every run starts clean, and deleting is itself under test |
| Scope | CRUD sync for feedings, sleeps and contractions, plus one offline scenario | Covers exactly what the sync engine guarantees, and local-first |
| Direction | Rotates per entity (feeding and contraction start on iOS, sleep on Android) | Every operation crosses platforms both ways without doubling run time |
| Orchestrator | Node/TS script `scripts/e2e/run-sync.ts`, Maestro per step and device | Maestro runs one device per flow; scenarios as data are easy to extend |
| Readiness | The runner checks and boots everything itself, but never logs in to Google | One command from zero to result |
| Flakiness | Waits up to 20 s (offline 30 s), no retries | Real sync races must not be masked |
| Report | Summary table + screenshots of both devices to `e2e-artifacts/` | Evidence for the plans' manual checks, and fast diagnosis |
| Workflow | `lessons.md` rule + `CLAUDE.md` section; plans touching sync or entry UI list the run as an automated criterion | So the tests are actually run |

## Scope

**In scope:**
- the dev-login (backend + app);
- the `TEST_IDS` registry and `testID`s on the feeding, sleep and contraction UI;
- Maestro flows;
- the runner with preflight, device boot, guard and reporting;
- four scenarios;
- the docs and the lesson.

**Out of scope:**
- mobile CI;
- real Google sign-in in tests;
- unlink / relink, crash recovery, language switch;
- medicine scenarios (added by `medicine-log`);
- retries;
- automation on the physical phones.

## Architecture / Approach

The runner (Node 25, TypeScript) runs preflight (local-URL guard, Metro, backend, dev profile, Maestro) and boots and clears the devices. It signs them in through `babytrack://dev-login`, then runs each scenario as an ordered list of `{ device, flow, env }` steps. Each step is one `maestro --device … test .maestro/<flow>.yaml -e NOTE=…` call. Action flows add, edit or delete by `testID` and note; check flows wait for the note to appear or disappear on the other device. Screenshots of both devices are taken after every check.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Dev-only test login | `/api/auth/dev-login` (dev profile), the app deep link, tests that it is absent outside dev | Security: the bypass leaking beyond dev |
| 2. Stable UI identifiers | `TEST_IDS` + `testID`s, drift guard | Ids repeated across swipeable rows |
| 3. Runner + feeding scenario | `npm run e2e:sync`, preflight, device boot, report, first passing scenario | Device and dev-client quirks (dev menu, boot timing) |
| 4. All scenarios + workflow | Sleep, contraction, offline; `CLAUDE.md` + lesson | Offline also cuts Metro on the emulator |

**Prerequisites:** Metro and the dev backend running; the iPhone 17 simulator and the `BabyTrack_API_35` emulator with the dev client installed; Maestro and Java 17 via mise.
**Estimated effort:** ~3–4 sessions across 4 phases.

## Open Risks & Assumptions

- The test accounts replace the real-account sessions on the simulator and the emulator; real phones are unaffected.
- Duplicated row ids under RNGH `Swipeable` need scoped selectors. This is verified early in Phase 2 with `maestro hierarchy`.
- After merging, `medicine-log` needs a rebase and plan updates: the reset includes `medicine_doses`, E2E becomes a regression gate, and a medicine scenario is added.

## Success Criteria (Summary)

- One command proves two-device sync for every entity, and offline, from a clean start, with screenshots.
- The test login can't be reached outside dev, and real accounts stay untouched.
- Later plans run the E2E as a standard check.
