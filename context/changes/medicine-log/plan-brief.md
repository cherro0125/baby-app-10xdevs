# Medicine Log — Plan Brief

> Full plan: `context/changes/medicine-log/plan.md`

## What & Why

Parents log medicine doses after birth (time, name, amount, optional reason and note), and the partner sees, edits and deletes them within seconds (roadmap S-07, FR-020/021, FR-022–024). This is the last roadmap slice. Medicine carries the highest safety stake: an unclear log can lead to a double dose. So the sheet shows when the same medicine was last given and by whom. It gives no dosing advice (PRD non-goal).

## Starting Point

Feedings, contractions and sleeps already sync through one engine (`src/sync/`), and the backend has a proven upsert pattern (the sleep domain). But the engine assumes every entry has a start and an end. The native tab bar is also full: Android crashes on a sixth tab (`TabsHost.kt:89-91`).

## Desired End State

- **Tabs:** Contractions · Feeding · Sleep · Medicine · Settings. Settings contains the partner section, and invite links still open it.
- **Medicine tab:** a "Log medicine" sheet with chips of recent names, name and amount (required), reason and note (optional), and a time that defaults to now and can't be in the future. Under the name the sheet shows "Last given …".
- **The log** is grouped by day, with swipe-delete and edit for both partners.
- **Sync:** doses reach the other phone within ~5 s; the other entities sync exactly as before.

## Key Decisions Made

| Decision | Choice | Why |
| --- | --- | --- |
| Tab limit | Partner becomes a section of Settings | Partner linking and settings are rare; the tabs stay for daily logging |
| Invite links | `+native-intent.tsx` rewrites `partner` to `/settings` | Old and new links work with no backend change |
| Entry flow | One sheet, time defaults to now | A dose is a single moment, so no timer, running row or crash recovery |
| Required fields | Name + amount; reason optional | Captures what matters for double-dose safety, with less friction at 3 AM |
| Amount | Free text (≤ 50 chars) | Fits any form (ml, tablets, drops); sums would edge into dosing advice |
| Double-dose aid | "Last given: time (ago) · author" for the same name | Facts from the log, with no threshold, so it stays inside the PRD non-goal |
| Name entry | Chips of the 5 most recent names (fill name + amount) | Faster one-handed, and consistent names make "last given" reliable |
| List | Day sections (Today / Yesterday / date) | A medicine log is read across days; the time alone becomes ambiguous |
| Engine | Config gains a time column and an optional end column | One engine; the existing three name `started_at` / `ended_at`, so they don't change |
| Tests | Engine + backend + pure helpers | The riskiest parts (shared engine, double-dose lookup) are tested before the phones |

## Scope

**In scope:**
- the backend `medicine_doses` domain (V9/V10, PUT upsert, shared, delete);
- the engine generalisation;
- Partner moved into Settings, with the deep-link rewrite;
- the Medicine hook, helpers, sheet, list and tab;
- EN/PL strings and tests.

**Out of scope:**
- dose thresholds, warnings or validation;
- a saved medicine list;
- a structured amount;
- medicine timers;
- day sections on the other lists;
- the sleep-log sync follow-ups;
- push notifications and the disclaimer.

## Architecture / Approach

The backend copies the sleep domain with `given_at` in place of a start and end. `EntitySyncConfig` gains `timeColumn` / `serverTime`, used for the page window and legacy matching, and `endColumn` / `serverEnd`, where null means the entry is always uploadable. `useMedicineDoses` is a thin hook on `useEntitySync`. Pure helpers (`lastGiven`, `recentMedicines`, `groupByDay`, `buildGivenAt`, `formatDayLabel`) hold the logic that keeps doses from being given twice, and the UI only renders their results.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Backend | `/api/medicine-doses` with idempotent PUT, tests | Low; it copies the proven sleep pattern |
| 2. Engine | Entries without an end; the existing three unchanged | Regressions in three working entities, checked by engine tests and a phone regression |
| 3. Partner → Settings | 4 tabs, partner section, invite-link rewrite | Deep link handling on a cold start vs. an app already running |
| 4. Medicine | Data, hook, helpers, sheet, list, tab, EN/PL | UX of the time picker around midnight, and the future-time rule |

**Prerequisites:** the sleep-log engine (merged); a dev backend; the two-account simulator rig (iPhone 17 simulator + Android 35 emulator, linked, Maestro), where the agent runs the manual checks. The physical phones are used for the final confirmation; the iPhone dev build needs a rebuild first (its 7-day profile has expired).
**Estimated effort:** ~3–4 sessions across 4 phases.

## Open Risks & Assumptions

- The `+native-intent.tsx` API is checked against the Expo SDK 56 docs at implementation time. If it doesn't cover cold starts, the fallback is to change the backend `deepLink` to `babytrack://settings?token=`.
- "Last given" relies on consistent names; the chips and case-insensitive matching reduce, but don't remove, the gap left by typos.
- A fourth polling entity adds to the open sync write-load follow-up from sleep-log.

## Success Criteria (Summary)

- A parent logs a dose in a few taps, and the partner sees it within seconds, attributed.
- Before logging, both parents see when that medicine was last given and by whom.
- Partner linking still works from Settings, and nothing regresses in contractions, feeding or sleep.
