<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Two-Device E2E Partner Sync

- **Plan**: context/changes/e2e-partner-sync/plan.md
- **Scope**: Phase 1 of 4 (commit 860a919)
- **Date**: 2026-12-08
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

**Success criteria (re-run 2026-12-08):**
- `./gradlew test` passes (66 tests, including DevAuthControllerTest 4/4 and DevAuthAbsentTest 1/1).
- `npm test` passes (86/86).
- `npx tsc --noEmit` passes.
- `npm run lint` has 0 errors and 1 warning, which was already there.
- Manual rows 1.5 and 1.6 were run by the agent on the simulator rig, with screenshots. Row 1.7 was confirmed by the user.

**Production exposure checked:**
- Cloud Run deploys with `SPRING_PROFILES_ACTIVE=prod`.
- `application.yml`, `application-prod.yml`, the Dockerfile and `build.gradle.kts` don't activate or include `dev`.
- The 404 test fails if `@Profile` is removed.

## Findings

### F1 — The bypass is gated by one profile; `dev,prod` together would expose it in production

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend/src/main/kotlin/com/babytrack/devauth/DevAuthController.kt:25, DevLoginService.kt:30
- **Detail**:
  - Both beans are `@Profile("dev")`, and `/api/auth/**` is `permitAll`.
  - If someone ever set `SPRING_PROFILES_ACTIVE=dev,prod`, prod's datasource would win, because the later profile overrides. The app would start against Cloud SQL with a public password-less login.
  - `DevAuthAbsentTest` covers only "no profile". It checks the URL, not the beans.
  - Related: any dev backend on the local network exposes the test login to that network, limited to the test accounts on the dev database.
- **Fix**: Change both annotations to `@Profile("dev & !prod")`, so a prod profile disables the beans even when dev is also active. Extend `DevAuthAbsentTest` to also assert that no `DevLoginService` bean exists.
  - Strength: one-word change in two places, with a Spring-native expression. It closes the dev+prod case without new config, and the bean check survives a path change.
  - Tradeoff: none significant.
  - Confidence: HIGH. Profile expressions (`&`, `!`) are supported since Spring 5.1.
  - Blind spot: a test of the actual dev+prod combination needs the prod datasource config, so it is not added.
- **Decision**: FIXED: `@Profile("dev & !prod")` on `DevAuthController` and `DevLoginService`. `DevAuthAbsentTest` gained `no dev-login beans exist outside the dev profile` (asserts `NoSuchBeanDefinitionException` for both beans).

### F2 — KDoc and plan claim no other user is touched, but unlinking does touch them

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: DevLoginService.kt:26-27, 64-67; plan.md Critical Implementation Details ("only ever creates or modifies the two fixed test users")
- **Detail**: When a test account is linked to someone else, `deleteByUserId(testUser.id)` deletes the shared `partner_links` row, so the real partner is unlinked too. That is acceptable on a dev database, but the docs say the opposite.
- **Fix**: Reword the KDoc and the plan line: "…creates or modifies only the two test users, and removes any partner link between a test account and another user."
- **Decision**: FIXED: the `DevLoginService` KDoc and the plan's Critical Implementation Details line now say that a link between a test account and another user is removed.

### F3 — The reset test covers only feedings

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: backend/src/test/kotlin/com/babytrack/devauth/DevAuthControllerTest.kt (reset test)
- **Detail**: The test seeds feedings only, so deleting sleeps and contractions in `reset` isn't asserted.
- **Fix**: Seed one sleep and one contraction per user as well, and assert that the test users' rows are gone and the real user's rows remain.
- **Decision**: FIXED: the reset test seeds a feeding, sleep and contraction per user (`addEntries`) and asserts counts `[0,0,0]` for A and B and `[1,1,1]` for the real user. Dev-login tests: 6/6.

### F4 — Concurrent dev logins can hit the unique constraints and return 500

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: DevLoginService.kt:56-60, 69-71
- **Detail**:
  - The test-user upsert and the link creation both find first and then save.
  - On a fresh database, two simultaneous logins both insert `e2e-test-a` (unique `users.google_sub`) or both create the link (unique `partner_links` user ids), and one gets a 500.
  - The runner is sequential, so this isn't reachable today.
- **Fix**: State in the KDoc that dev logins must be sequential (the runner logs in A, then B).
- **Decision**: FIXED: the `DevLoginService` KDoc states that logins must be sequential and why.

### F5 — `router.replace('/')` may run before the new session state has rendered

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/app/dev-login.tsx:31
- **Detail**:
  - `devSignIn` resolves right after `setSession`, and the replace runs in the same promise callback.
  - At that moment the `(app)` group may still be behind `Stack.Protected guard={!!session}`.
  - It worked in manual check 1.6, but the ordering isn't guaranteed, and it could flake as "stuck on Loading…" in E2E runs.
- **Fix**: Navigate from an effect once `session` is set (`if (signedIn && session) router.replace('/')`) instead of inside the promise callback.
- **Decision**: FIXED: `dev-login.tsx` records `status` ('pending' | 'done' | 'failed'), and a separate effect calls `router.replace('/')` on failure or once `done` and `session` are both set.
