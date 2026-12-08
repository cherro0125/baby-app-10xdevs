<!-- PLAN-REVIEW-REPORT -->
# Plan Review: Medicine Log

- **Plan**: context/changes/medicine-log/plan.md
- **Mode**: Deep
- **Date**: 2026-12-07
- **Verdict**: REVISE → SOUND after triage (all 6 findings fixed in the plan)
- **Findings**: 0 critical, 3 warnings, 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| End-State Alignment | PASS |
| Lean Execution | PASS |
| Architectural Fitness | PASS |
| Blind Spots | WARNING |
| Plan Completeness | WARNING |

## Grounding

13/13 paths ✓, 5/5 symbols ✓ (`nearestTo`, `buildEditTimes`, `clockLocale`, `EntitySyncConfig` in 5 places, V8 as the latest migration), brief↔plan ✓, Progress↔Phase ✓ (4 phases, 28 rows before triage, 29 after; no checkboxes outside Progress).

Verified against the code:
- the Android 5-tab limit;
- the `sf` / `md` icon names (`pills`, `pills.fill`, `medication` are members of the typed unions);
- the engine blast radius: 5 config sites, and `ServerRow` is module-private.

## Findings

### F1 — The invite-link rewrite contract assumes the wrong path shape

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Completeness
- **Location**: Critical Implementation Details (Deep link); Phase 3 §3
- **Detail**:
  - The plan says `redirectSystemPath` maps a `partner` path "with or without a leading `/`". In expo-router 56 it actually receives the **raw URL**, `babytrack://partner?token=ABC` (`link/linking.js:58-76,116-121`). The scheme and host are stripped only later (`fork/extractPathFromURL.js`).
  - It also runs on **every** native launch: with `babytrack:///` on a normal start, and with dev-client URLs (`babytrack://expo-development-client/?url=…`).
  - A throw inside it can crash the app (`types.d.ts:28-46`).
  - It doesn't run on web, so a web `/partner?token=` link stops resolving.
- **Fix**:
  - Specify a pure `rewriteInviteLink(url): string` that maps `^babytrack://partner` (and `/partner`) with its query to `/settings?…` and returns every other URL unchanged.
  - `+native-intent.tsx` calls it inside try/catch and falls back to the input path.
  - Unit-test the mapping, covering a partner link, the root URL and a dev-client URL.
  - Add "web invite links" to What We're NOT Doing.
  - Strength: matches the verified API; the mapping is testable without a device.
  - Tradeoff: one more small file and test.
  - Confidence: HIGH, from file:line evidence in expo-router 56.2.20.
  - Blind spot: the exact raw URL Android delivers for links shared through some apps isn't verified.
- **Decision**: FIXED: Key Discoveries now records the verified `redirectSystemPath` API. The Critical Implementation Details deep-link rule and the Phase 3 §3 contract now specify a pure `rewriteInviteLink` (`src/components/invite-link.ts`) with tests, called from `+native-intent.tsx` inside try/catch. Criterion 3.1 names the tests, and web invite links were added to What We're NOT Doing.

### F2 — Moving the Partner screen into Settings needs more than "render it as a section"

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Blind Spots
- **Location**: Phase 3 §1–2
- **Detail**:
  - `partner.tsx` has four render branches. Each returns its own `SafeAreaView`, title and `BottomTabInset` padding, and one has its own `ScrollView` (l.157-287).
  - `settings.tsx` has no ScrollView, and pins Sign out with `marginTop: 'auto'` (l.82-85). Inside a ScrollView that works only with `contentContainerStyle={{ flexGrow: 1 }}`.
  - The code `TextInput` has no keyboard handling, and the ScrollView defaults to `keyboardShouldPersistTaps='never'`, so the first tap on Link only dismisses the keyboard.
  - The `token` param is never cleared (no `router.setParams`). If the section remounts on Settings, a declined invite prompts again.
- **Fix**: Spell out in the Phase 3 contract:
  - `PartnerSection` drops all screen roots, insets, paddings and its page title, and uses a section heading instead;
  - Settings uses a single `ScrollView` with `contentContainerStyle={{ flexGrow: 1 }}`, `keyboardShouldPersistTaps="handled"` and `automaticallyAdjustKeyboardInsets`;
  - after an invite is looked up (accepted, declined or failed), the token is cleared with `router.setParams({ token: undefined })`;
  - add the manual check "decline, leave Settings, come back: no prompt".
  - Strength: prevents double insets, a hidden input and repeat prompts, all found in the current code.
  - Tradeoff: slightly larger Phase 3.
  - Confidence: HIGH, from line evidence in both files.
  - Blind spot: whether `setParams` on a tab screen works the same in NativeTabs on both platforms. Verify it during the phase.
- **Decision**: FIXED: the Phase 3 §1 contract now covers all four branches and drops screen roots, insets, paddings and the page title, and the token is cleared with `router.setParams` after the lookup. The §2 contract specifies the ScrollView's `flexGrow`, persisted taps and keyboard insets. Manual criterion 3.9 and its Progress row were added.

### F3 — The future-time rule can block editing a partner's dose

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Phase 4 §3 (`buildGivenAt`)
- **Detail**:
  - The plan rejects a result more than 1 minute after `now`, but doesn't say that an untouched time skips that check.
  - A dose saved by a partner whose clock runs ahead would then fail as `'future'` on this phone, even for an edit of only the name or note.
  - `buildEditTimes` already applies its `'tooLong'` rule only when a time changed (`entry-edit.ts:76-81`).
- **Fix**: An untouched time returns the original before the future check. Add the test "an untouched future-skewed time is accepted".
- **Decision**: FIXED: Critical Implementation Details and the Phase 4 §3 `buildGivenAt` contract now skip the future check for an untouched time; the skew test was added to the test list.

### F4 — The "Last given" author needs props the sheet contract doesn't list

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 4 §5 (`MedicineDoseSheet`)
- **Detail**: The sheet renders the author as "You" or the partner label, but its contract `({ visible, dose, doses, onClose, onSave })` doesn't pass the current user id or the partner label.
- **Fix**: Add `currentUserId` and `partnerLabel` props, as `SleepList` / `FeedingList` take them.
- **Decision**: FIXED: both props added to the `MedicineDoseSheet` contract in Phase 4 §5.

### F5 — The engine phase under-lists the test configs and the hardcoded SQL

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 2 §1, §4
- **Detail**:
  - `src/db/__tests__/schema.test.ts:80` does build a contractions config, so it is not "only if". It and `entity-sync.test.ts:27` both need the four new fields.
  - The engine SQL to parametrise is concrete: `julianday(started_at)` at l.118/129/139/145, `ended_at IS NOT NULL` at l.198, and the `OrderByStartedAtDesc` notes at l.36/113.
- **Fix**: Name both test configs firmly and list these engine lines in the Phase 2 contract.
- **Decision**: FIXED: Phase 2 §1 lists the engine lines to change, and §4 names both test configs (with lines) and the window and legacy tests that must stay green.

### F6 — The testing strategy still assumes manual checks on two phones

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Desired End State "Verify", Testing Strategy, plan-brief Prerequisites
- **Detail**:
  - Since 2026-12-07 a two-account simulator rig exists: iPhone 17 simulator (account A) and Android 35 emulator (account B), driven with Maestro. The agent can run the manual sync checks on it itself.
  - The plan and brief still say "iPhone and Galaxy S25 Ultra", and the brief's iPhone-expiry prerequisite no longer gates testing.
- **Fix**: State that manual checks run first on the simulator rig (with screenshots as evidence) and that the physical phones are used for the final confirmation. Update the brief's prerequisites.
- **Decision**: FIXED: the plan's Verify line and a new "Devices" note in Manual Testing Steps describe the agent-run rig first and the phones for the final confirmation; the brief's prerequisites were updated.
