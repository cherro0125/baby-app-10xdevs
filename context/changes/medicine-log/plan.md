# Medicine Log Implementation Plan

## Overview

Add a medicine log (roadmap S-07, PRD FR-020/021, FR-022–024). A parent logs a medicine dose with time, name, amount, an optional reason and an optional note. Either partner sees, edits and deletes any dose within seconds.

Three things have to change first:
- **The sync engine** assumes every entry has a start and an end. A dose is a single moment, so the engine is generalised for entries without an end, and feedings, contractions and sleeps keep their current behaviour.
- **The tab bar** is full. Android allows at most 5 native tabs, so the Partner screen moves into Settings to make room for Medicine.
- **Double doses.** To reduce the risk of giving a medicine twice, the sheet shows when that medicine was last given and by whom. It shows facts from the log only, with no thresholds and no dosing advice (PRD non-goal).

## Current State Analysis

- **No medicine code anywhere** (backend, frontend, migrations V1–V8).
- **The backend pattern to copy** is the sleep domain:
  - `backend/src/main/kotlin/com/babytrack/sleep/{Sleep,SleepRepository,SleepService,SleepController,SleepException}.kt`;
  - `insertIfAbsent` (native `INSERT … ON CONFLICT (id) DO NOTHING`);
  - `upsert(…, allowCreate)` with the owner-or-partner check;
  - `PUT /{id}?create=` returns 201 or 200;
  - top-200 `/shared`;
  - a `GlobalExceptionHandler` 404 handler;
  - `SleepServiceTest` (Mockito), and the shared `InsertIfAbsentRepositoryTest` (Testcontainers Postgres).
- **The sync engine** (`src/sync/entity-sync.ts`) has hardcoded columns and fields:
  - `ServerRow` requires `startedAt` and `endedAt` (`:8-14`);
  - the download drops rows without an end (`:65`);
  - the own-row purge windows on `started_at` (`:114-120`);
  - legacy (`synced = 2`) matching uses `started_at` (`:126-147`);
  - the upload selects `ended_at IS NOT NULL` (`:198`);
  - `table` is a closed union (`:23`).

  `useEntitySync` requires `endedAt` on local rows and derives `initialActiveId` from it (`src/sync/use-entity-sync.ts:31,65`). The engine is covered by `src/sync/__tests__/entity-sync.test.ts` on real SQLite (`node:sqlite`).
- **Tabs:**
  - `src/components/app-tabs.tsx` has exactly 5 native tabs: index, feeding-log, sleep-log, partner, settings.
  - `react-native-screens` throws when a tab index reaches `BottomNavigationView.maxItemCount` (5) on Android (`node_modules/react-native-screens/android/.../tabs/host/TabsHost.kt:89-91`). iOS would move a 6th tab under "More".
- **Partner screen:**
  - `src/app/(app)/partner.tsx` (395 lines) reads the invite token from `useLocalSearchParams<{ token?: string }>()` (`:19`) and polls while focused (`useIsFocused`).
  - The backend builds invite links as `babytrack://partner?token=…` (`backend/.../partner/PartnerController.kt:28`).
  - `src/app/(app)/settings.tsx` (91 lines) holds language and sign-out.
- **Reusable UI and helpers:**
  - `TimeRow` (`src/components/time-row.tsx`);
  - `nearestTo` / `buildEditTimes` (`src/components/entry-edit.ts`, nearest day ±12 h, untouched time kept exactly);
  - the swipe-delete row with confirm and author label (`src/components/sleep-row.tsx`);
  - `formatClockTime`, `formatDurationMinutes` and `clockLocale` (`src/i18n/format.ts`).
- **Local DB:** `runMigrations` (`src/db/schema.ts`) is memoised. A new table needs only `CREATE TABLE IF NOT EXISTS`; `PRAGMA user_version` stays at 2.

## Desired End State

- **Tabs:**
  - Native: Contractions · Feeding · Sleep · Medicine · Settings, 5 tabs on Android and iOS.
  - Web: the same five.
  - Settings shows the partner section (link, invite, unlink) above language and sign-out.
  - An invite link `babytrack://partner?token=…` opens Settings with the invite prompt, as the Partner tab did.
- **Medicine tab:**
  - A **Log medicine** button opens a sheet:
    - chips for the 5 most recently used names, where a tap fills name and amount;
    - name and amount (both required);
    - reason and note (both optional);
    - the time, defaulting to now; it can be moved back with the hour and minute steppers, but not into the future.
  - Under the name the sheet shows "Last given: 14:20 (2h 10m ago) · <author>" for the same name, compared without case or surrounding spaces.
  - The log is grouped under Today / Yesterday / date headers. A row shows time, name, amount, reason or note, and the author.
  - Tapping a row opens the same sheet in edit mode. Swipe deletes after a confirm, for own and partner doses.
- **Sync:** a dose logged on one phone appears on the other within ~5 s as one row. Own edits and deletes work offline and upload later; a partner edit offline shows the save error. Feedings, contractions and sleeps sync exactly as before.
- **Strings and checks:** all strings are in `en.ts` and `pl.ts`, and these pass: `npm test`, `npx tsc --noEmit`, `npm run lint` and `./gradlew test`.

Verify: the automated suites, then the manual steps in Testing Strategy. The agent runs them first on the two-account simulator rig, with screenshots as evidence; the user confirms on the physical iPhone and Galaxy S25 Ultra.

### Key Discoveries:

- Android tab limit: `TabsHost.kt:89-91` (`require(index < bottomNavigationViewMaxItemCount)`). A sixth `NativeTabs.Trigger` crashes the app on the Samsung.
- `expo-router` 56.2.20 supports `src/app/+native-intent.tsx` with a named export `redirectSystemPath({ path, initial }): string | null | Promise<string | null>` (`node_modules/expo-router/build/types.d.ts:28-46`). It rewrites incoming system URLs before routing, so the backend's invite link can stay as it is. Its inputs and limits:
  - `path` is the **raw URL** (`babytrack://partner?token=ABC`). The scheme and host are stripped only later (`fork/extractPathFromURL.js`).
  - It runs on every native launch: with `babytrack:///` on a normal start, and with dev-client URLs (`babytrack://expo-development-client/?url=…`).
  - A throw inside it can crash the app.
  - It is not called on web.
- The engine's own-purge window and legacy matching need the column the server sorts by (`…OrderBy<Time>Desc`). For doses that column is `given_at`.
- PRD §Non-Goals: "it does not validate medicine doses, flag drug interactions, or suggest treatments." The "last given" line is log data with no threshold.
- Lessons:
  - every user-visible string goes through `t()` with EN + PL keys, and times and durations through `src/i18n/format.ts`;
  - navigation uses typed routes.

## What We're NOT Doing

- Dose thresholds, interval warnings, dosage validation or interaction checks (PRD non-goal).
- A saved list of medicines (its own table, sync or management screen). The chips come from the log itself.
- A structured amount (number + unit) or sums of doses.
- Timers, running entries or crash recovery for medicines. A dose is a single moment.
- Changing the backend invite link format or the partner backend.
- Day sections for the feeding, sleep or contraction lists.
- The sync follow-ups from sleep-log (write load, connection sharing, 4xx retry, running sleep visibility).
- Push notifications, the medical disclaimer.
- Web invite links: `+native-intent` is native-only, so a web `/partner?token=` URL stops resolving once the route is removed.

## Implementation Approach

Backend first (Phase 1), so the client can rely on `PUT /api/medicine-doses/{id}`. Then the engine learns about entries without an end without changing the existing three (Phase 2). Engine tests and a phone regression of feedings, sleeps and contractions gate it. Then the navigation frees a tab (Phase 3), independently of medicine, so the deep-link move can be checked on its own. Finally the medicine data, hook and UI go on top (Phase 4).

## Critical Implementation Details

- **Engine config contract.** Phases 2 and 4 depend on these names; the internals are the implementer's.

  ```ts
  type ServerRow = { id: string; userId: string; createdAt: string };
  export interface EntitySyncConfig<TServer extends ServerRow> {
    table: 'feedings' | 'contractions' | 'sleeps' | 'medicine_doses';
    endpoint: string;
    tombstoneKey: string;
    dataColumns: readonly string[];
    /** Local column the server orders by (DESC): page window and legacy matching. */
    timeColumn: string;
    /** The same instant on a server row. */
    serverTime: (row: TServer) => string;
    /** Local end column for entries that run; null for point-in-time entries, which are always uploadable. */
    endColumn: string | null;
    /** End of a server row; required when endColumn is set. Rows without an end are not stored. */
    serverEnd?: (row: TServer) => string | null;
    fromServer: (row: TServer) => unknown[];
    uploadBody: (row: Record<string, unknown>) => object;
  }
  ```

  Feedings, contractions and sleeps set `timeColumn: 'started_at'`, `serverTime: (r) => r.startedAt`, `endColumn: 'ended_at'` and `serverEnd: (r) => r.endedAt`. Column names are interpolated into SQL, so they come only from these module-level configs, never from data.
- **Time validation for doses.**
  - The sheet builds the dose time with the same nearest-day rule as `buildEditTimes`, around the original time (now for a new dose). An untouched time stays exact.
  - A **changed** time later than now plus 1 minute is rejected with `medicine.edit.futureTime`. An untouched time is never rejected, like `'tooLong'` in `buildEditTimes`. A dose saved by a partner whose clock runs ahead must stay editable for its name, amount, reason or note. Example: 02:00 picked at 01:00 resolves to today 02:00, which is in the future. To mean last night, the user picks 23:00, which resolves to yesterday.
- **Deep link.** A pure `rewriteInviteLink(url)` maps the raw `babytrack://partner…` URL (and a bare `/partner…` path) to `/settings` with the same query, and returns every other URL unchanged, including `babytrack:///` and dev-client URLs. `+native-intent.tsx` calls it inside try/catch and returns the input path on any error. Settings passes its `token` search param to `PartnerSection`. The section's auto-lookup must still run when the param changes while Settings is already mounted.

## Phase 1: Backend — medicine_doses domain

### Overview

Create the `medicine_doses` table and a Spring domain with an idempotent `PUT` upsert. It has no legacy `POST`/`PATCH`, because new clients never need them.

### Changes Required:

#### 1. Migrations

**Files**: `backend/src/main/resources/db/migration/V9__create_medicine_doses.sql`, `V10__add_medicine_doses_constraints.sql`

**Intent**: Storage for doses, following V7/V8.

**Contract**:
- `medicine_doses`:
  - `id UUID PK`;
  - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`;
  - `given_at TIMESTAMPTZ NOT NULL`, `name VARCHAR(100) NOT NULL`, `amount VARCHAR(50) NOT NULL`;
  - `reason VARCHAR(200)`, `note TEXT`;
  - `created_at` and `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
- Index `(user_id, given_at DESC)`.
- V10 adds the CHECKs `length(btrim(name)) > 0` and `length(btrim(amount)) > 0`.

#### 2. Domain

**Files**: `backend/src/main/kotlin/com/babytrack/medicine/{MedicineDose,MedicineDoseRepository,MedicineDoseService,MedicineDoseController,MedicineDoseException}.kt`, `backend/src/main/kotlin/com/babytrack/config/GlobalExceptionHandler.kt`

**Intent**: The same identity-stable write path and owner-or-partner rule as sleeps.

**Contract**:
- **Entity** `MedicineDose` with the `user` relation plus the read-only `userId` mirror, which is set on insert (the sleep/feeding fix).
- **Repository:**
  - `findTop200ByUserIdOrderByGivenAtDesc` and `findTop200ByUserIdOrUserIdOrderByGivenAtDesc`;
  - `insertIfAbsent(id, userId, givenAt, name, amount, reason, note, now): Int`.
- **Service:**
  - `upsert(id, requesterId, givenAt, name, amount, reason, note, allowCreate = true): MedicineDoseUpsertResult(dose, created)`;
  - it trims name and amount and requires them non-blank (`IllegalArgumentException`);
  - it does a full replace, where a null reason or note clears it;
  - a stranger, or a missing id with `allowCreate = false`, gets `MedicineDoseNotFoundException`;
  - `listShared(userId)`, `list(userId)` and `delete(id, requesterId)` work like sleep.
- **Controller** `/api/medicine-doses`:
  - `PUT /{id}?create=true|false` with body `UpsertMedicineDoseRequest(@NotNull givenAt, @NotBlank @Size(max = 100) name, @NotBlank @Size(max = 50) amount, @Size(max = 200) reason?, @Size(max = 2000) note?)`;
  - it responds 201 (created) or 200 (replaced) with `MedicineDoseDto(id, userId, givenAt, name, amount, reason, note, createdAt)`;
  - `GET /`, `GET /shared` and `DELETE /{id}` (204).
- **`GlobalExceptionHandler`:** `MedicineDoseNotFoundException` → 404 ProblemDetail, like the sleep handler.

#### 3. Tests

**Files**: `backend/src/test/kotlin/com/babytrack/medicine/MedicineDoseServiceTest.kt` (new), `backend/src/test/kotlin/com/babytrack/InsertIfAbsentRepositoryTest.kt`

**Intent**: Lock the upsert contract in the Mockito style of `SleepServiceTest`, and check the native insert and CHECKs on real Postgres.

**Contract**:
- **Service tests:**
  - an unknown id is created with that id and the requester as owner;
  - an owner replace clears reason and note;
  - a partner replace keeps the owner;
  - a stranger gets not found;
  - `allowCreate = false` on a missing id gets not found, and on an existing partner row replaces it without inserting;
  - a blank name or amount throws `IllegalArgumentException`;
  - name and amount are stored trimmed;
  - `listShared` includes the partner's doses;
  - `delete` by a stranger gets not found.
- **Repository tests:**
  - `insertIfAbsent` inserts once with null reason and note;
  - a blank name is rejected by the CHECK.

### Success Criteria:

#### Automated Verification:

- Backend tests pass: `cd backend && ./gradlew test`
- Backend starts in dev profile and Flyway applies V9 and V10: `cd backend && ./gradlew bootRun --args='--spring.profiles.active=dev'`

#### Manual Verification:

- `PUT /api/medicine-doses/{new uuid}` returns 201 with that id; repeating returns 200 with no second row (curl against the dev backend)
- `PUT …?create=false` on a missing id returns 404; a blank name or an amount over 50 characters returns 400
- The partner's `GET /api/medicine-doses/shared` includes the dose; a non-partner `DELETE` returns 404

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Sync engine for entries without an end

### Overview

Generalise `entity-sync.ts` and `use-entity-sync.ts` so an entity can name its time column and have no end column. The three existing entities keep their exact behaviour.

### Changes Required:

#### 1. Engine config

**File**: `src/sync/entity-sync.ts`

**Intent**: Replace the hardcoded `started_at` / `ended_at` and `startedAt` / `endedAt` with the config fields from Critical Implementation Details.

**Contract**:
- `ServerRow` drops `startedAt` and `endedAt`.
- The download filter uses `serverEnd` only when `endColumn` is set.
- The page window uses `serverTime` of the last row, and the own purge and legacy matching use `timeColumn`.
- The upload adds `AND <endColumn> IS NOT NULL` only when `endColumn` is set.
- `table` gains `'medicine_doses'`.
- Comments that mention `startedAt` are updated to describe the time column.
- Places to change today, in `src/sync/entity-sync.ts`:
  - the `ServerRow` type, l.8-14;
  - the `table` union, l.23;
  - the end filter on the download, l.65;
  - the page window from `startedAt`, l.113-114;
  - `julianday(started_at)` at l.118, 129, 139 and 145;
  - the start list for legacy matching, l.126;
  - the upload `ended_at IS NOT NULL`, l.198;
  - the `OrderByStartedAtDesc` comments, l.36 and l.113.

#### 2. Hook helper

**File**: `src/sync/use-entity-sync.ts`

**Intent**: Accept local rows without an end.

**Contract**:
- `TLocal extends { id: string; userId: string; endedAt?: string | null }`.
- `initialActiveId` stays "first own row with `endedAt === null`", so rows without the field never count as running.

#### 3. Existing configs

**Files**: `src/hooks/use-feedings.ts`, `src/hooks/use-contractions.ts`, `src/hooks/use-sleeps.ts`

**Intent**: Keep behaviour identical by naming the current columns explicitly.

**Contract**: Each config adds `timeColumn: 'started_at'`, `serverTime: (r) => r.startedAt`, `endColumn: 'ended_at'` and `serverEnd: (r) => r.endedAt`. Nothing else changes.

#### 4. Engine tests

**Files**: `src/sync/__tests__/entity-sync.test.ts` (feeding `CONFIG`, l.27), `src/db/__tests__/schema.test.ts` (contractions config, l.80)

**Intent**: Prove the existing rules still hold, and cover a point-in-time entity on real SQLite.

**Contract**:
- Both existing test configs get the four new fields. All existing cases stay green, including the full-page window test (l.272) and the legacy-row tests (l.334-404), which rely on `started_at`.
- New cases use a test table with a `given_at` column and `endColumn: null`:
  - own unsynced rows are uploaded via `PUT` without any end condition;
  - server rows are stored, since none are dropped for a missing end;
  - own synced rows missing from a full page are purged only inside the `given_at` window;
  - a tombstoned id is not re-inserted, and its tombstone is sent;
  - a partner edit stores the returned row.

### Success Criteria:

#### Automated Verification:

- Jest passes, including the existing and new engine tests: `npm test`
- Type checking passes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`
- No hardcoded start/end columns are left in the engine: `! grep -nE "started_at|ended_at|startedAt|endedAt" src/sync/entity-sync.ts`

#### Manual Verification:

- Regression on both phones with a linked partner: a feeding, a sleep and a contraction each log, edit and delete on one phone and show up on the other within ~5 s as one row
- A running sleep or contraction still offers Continue / End now after a force close

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: Partner moves into Settings

### Overview

Free a tab slot: the Partner screen becomes a section of Settings, and invite links are redirected there.

### Changes Required:

#### 1. Partner section

**Files**: `src/components/partner-section.tsx` (new, from `src/app/(app)/partner.tsx`), `src/app/(app)/partner.tsx` (deleted)

**Intent**: Keep all partner behaviour (link status, invite code, share, enter code, accept or decline, unlink, polling while focused) as a component.

**Contract**:
- `PartnerSection({ deepLinkToken }: { deepLinkToken?: string })` renders the content of all four current branches (loading, linked, confirm, unlinked; `partner.tsx:157-287`). It drops every screen-level piece:
  - no `SafeAreaView`, no `ScrollView`, no `flex: 1`;
  - no `BottomTabInset` padding;
  - no page title: a section heading (`partner.title`) replaces it.
- The auto-lookup runs whenever `deepLinkToken` changes.
- Once the lookup has been handled (the prompt is shown, or the lookup failed), the token is cleared with `router.setParams({ token: undefined })`. A remount of Settings then never re-prompts a declined invite.
- The polling stays gated on `useIsFocused()`, which now means the Settings tab is focused.

#### 2. Settings screen

**File**: `src/app/(app)/settings.tsx`

**Intent**: One scrollable screen: the partner section, then language, then sign-out.

**Contract**:
- It reads `token` via `useLocalSearchParams<{ token?: string }>()` and passes it to `PartnerSection`.
- It wraps its content in one `ScrollView`, because the partner content can be taller than the screen:
  - `contentContainerStyle={{ flexGrow: 1 }}`, so Sign out stays pinned to the bottom by its `marginTop: 'auto'` (`settings.tsx:82-85`);
  - `keyboardShouldPersistTaps="handled"`, so the first tap on Link works while the code keyboard is open;
  - `automaticallyAdjustKeyboardInsets`, so the code input isn't hidden under the keyboard.
- The existing layout tokens (`BottomTabInset`, `MaxContentWidth`) stay.

#### 3. Invite deep link

**Files**: `src/app/+native-intent.tsx` (new), `src/components/invite-link.ts` (new), `src/components/__tests__/invite-link.test.ts` (new)

**Intent**: Keep `babytrack://partner?token=…` working without a backend change.

**Contract**:
- **`rewriteInviteLink(url: string): string`** in `invite-link.ts`:
  - `babytrack://partner?token=ABC` and `/partner?token=ABC` → `/settings?token=ABC`;
  - a partner URL without a query → `/settings`;
  - anything else is returned unchanged.
- **`+native-intent.tsx`** exports `redirectSystemPath({ path })`, which returns `rewriteInviteLink(path)` inside try/catch and falls back to `path`.
- **Tests:**
  - partner link with a token, with a leading slash and without a query;
  - the root URL `babytrack:///` unchanged;
  - a dev-client URL unchanged;
  - an unrelated path unchanged.

#### 4. Tabs

**Files**: `src/components/app-tabs.tsx`, `src/components/app-tabs.web.tsx`

**Intent**: Remove the Partner trigger.

**Contract**:
- Native: index, feeding-log, sleep-log, settings.
- Web: the same four.
- The `tabs.partner` locale key is removed from EN and PL if nothing else uses it; `partner.*` keys stay.

### Success Criteria:

#### Automated Verification:

- Jest passes, including the invite-link rewrite tests, key parity and the hardcoded-string guard: `npm test`
- Type checking passes after Metro has regenerated typed routes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`
- The partner route is gone: `test ! -f "src/app/(app)/partner.tsx"`

#### Manual Verification:

- Both phones show 4 tabs; Settings shows the partner section with the current link state, then language and sign-out
- Creating an invite, sharing it and opening the link on the other phone shows the accept prompt in Settings; accepting links both accounts
- Unlink from Settings works on both phones, and the feeding, sleep and contraction lists drop the partner's entries
- A link opened while the app is already on another tab switches to Settings with the prompt
- Declining an invite, leaving Settings and coming back shows no prompt again; the code input stays visible above the keyboard and Link works on the first tap

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 4: Medicine — data and UI

### Overview

Add the local table, the `useMedicineDoses` hook on the engine, the pure helpers for "last given", chips, day grouping and time validation, the sheet, the list and the Medicine tab.

### Changes Required:

#### 1. Local table and types

**Files**: `src/db/schema.ts`, `src/db/types.ts`

**Intent**: Local-first storage for doses.

**Contract**:
- `CREATE TABLE IF NOT EXISTS medicine_doses` (`id`, `user_id`, `given_at`, `name`, `amount`, `reason`, `note`, `created_at`, `updated_at`, `synced`) is added to the existing block, with no `user_version` change.
- `LocalMedicineDose` uses camelCase fields.

#### 2. Hook

**File**: `src/hooks/use-medicine-doses.ts` (new)

**Intent**: The data hook for the Medicine screen, on the engine.

**Contract**:
- **Config** `MEDICINE_DOSE_SYNC`:
  - `table: 'medicine_doses'`, `endpoint: '/api/medicine-doses'`, `tombstoneKey: 'medicineDoseId'`;
  - `dataColumns: ['given_at', 'name', 'amount', 'reason', 'note']`;
  - `timeColumn: 'given_at'`, `serverTime: (r) => r.givenAt`, `endColumn: null`;
  - `uploadBody` `{ givenAt, name, amount, reason, note }`.
- **`useMedicineDoses(hasPartner)`** returns `{ doses, isLoading, add(input), edit(id, input), remove(id) }`. The loader orders by `given_at DESC LIMIT 200`.
- **Input type** `MedicineDoseInput = { givenAt: Date; name: string; amount: string; reason: string | null; note: string | null }`, in `src/components/entry-edit.ts`.
- **`add`** inserts an own row with `synced = 0` and reloads.
- **`edit`:**
  - throws if the row no longer exists;
  - an own row gets a local update plus `synced = 0`;
  - a partner row goes through `editPartner`;
  - it logs with the `[useMedicineDoses]` prefix and rethrows, like the other hooks.
- **`remove`** delegates to the engine.

#### 3. Pure helpers

**Files**: `src/components/medicine-dose.ts` (new), `src/components/entry-edit.ts`, `src/components/__tests__/medicine-dose.test.ts` (new), `src/components/__tests__/entry-edit.test.ts`

**Intent**: Keep the logic that protects against double doses testable without UI.

**Contract**:
- `normalizeMedicineName(name)`: trim, collapse inner whitespace, lower-case (locale-independent).
- `lastGiven(doses, name, excludeId?)`: the most recent dose with the same normalized name, from either partner, or null.
- `recentMedicines(doses, limit = 5)`: distinct normalized names, newest first. Each item has the display name and the amount from its latest dose.
- `groupByDay(doses)`: `{ day: Date (local midnight); doses }[]`, newest day first, doses newest first.
- `buildGivenAt(original: Date, time: ClockTime, now: Date)` in `entry-edit.ts`, reusing `nearestTo`:
  - an untouched time returns the original instant, with no future check;
  - otherwise it returns the date, or `'future'` when the result is more than 1 minute after `now`.
- Tests:
  - case and whitespace variants match;
  - `excludeId` skips the dose being edited;
  - chips are de-duplicated and capped at 5;
  - day grouping across midnight;
  - `buildGivenAt` resolving 23:00 at 01:00 to yesterday;
  - 02:00 at 01:00 resolves to future;
  - an untouched time is kept exactly;
  - an untouched time that lies in the future (partner clock skew) is accepted.

#### 4. Formatting

**File**: `src/i18n/format.ts`, `src/i18n/__tests__/format.test.ts`

**Intent**: Day headers in the user's language.

**Contract**:
- `formatDayLabel(t, day: Date, lng: string, now: Date)` returns:
  - `t('format.today')` or `t('format.yesterday')`;
  - otherwise `toLocaleDateString(clockLocale(…), { weekday: 'short', day: 'numeric', month: 'short' })`.
- Tested for today, yesterday and older, in EN and PL.

#### 5. Components and screen

**Files**: `src/components/medicine-dose-sheet.tsx`, `src/components/medicine-dose-row.tsx`, `src/components/medicine-dose-list.tsx` (all new), `src/app/(app)/medicine-log.tsx` (new)

**Intent**: The Medicine UI, following the sleep components.

**Contract**:
- **`MedicineDoseSheet({ visible, dose, doses, currentUserId, partnerLabel, onClose, onSave })`** is one sheet for add (`dose === null`) and edit. `currentUserId` and `partnerLabel` give the "Last given" author, as `SleepList` / `FeedingList` take them:
  - `KeyboardAvoidingView`, with the title `medicine.add.title` or `medicine.edit.title`;
  - chips from `recentMedicines(doses)`;
  - `TextInput`s: name (`maxLength 100`), amount (`maxLength 50`), reason (`maxLength 200`) and note (`maxLength 2000`, multiline);
  - one `TimeRow` for the time;
  - the "last given" line from `lastGiven(doses, name, dose?.id)`, rendered with `formatClockTime`, `formatDurationMinutes` and the author ("You" or the partner label);
  - errors stored as keys: `medicine.edit.nameRequired`, `medicine.edit.amountRequired`, `medicine.edit.futureTime`, `feeding.edit.saveFailed`;
  - Save is disabled while saving, and a rejection keeps the sheet open.
- **`MedicineDoseRow`:**
  - swipe-delete with confirm, and author label, as in `sleep-row.tsx`;
  - main line: clock time · name; secondary line: amount, then reason or note when present;
  - no badge.
- **`MedicineDoseList`:**
  - day sections from `groupByDay`, with headers from `formatDayLabel`;
  - empty state `medicine.empty`.
- **`MedicineLogScreen`:**
  - a **Log medicine** button (`medicine.logButton`), styled like the timers' start button;
  - the list;
  - the sheet is open for add or for a tapped row, and `handleSave` rethrows so the sheet stays open on failure;
  - no recovery modal.

#### 6. Tabs and translations

**Files**: `src/components/app-tabs.tsx`, `src/components/app-tabs.web.tsx`, `src/i18n/locales/en.ts`, `src/i18n/locales/pl.ts`

**Intent**: The Medicine tab and its strings.

**Contract**:
- **Native trigger** `medicine-log` between `sleep-log` and `settings`, with `sf={{ default: 'pills', selected: 'pills.fill' }}` and `md="medication"`.
- **Web trigger** `<TabTrigger name="medicine-log" href="/medicine-log" asChild>`.
- **New keys, EN / PL:**
  - `tabs.medicine`: "Medicine" / "Leki";
  - `medicine.logButton`: "Log medicine" / "Zapisz lek";
  - `medicine.empty`: "No medicine logged yet" / "Nie zapisano jeszcze leków";
  - `medicine.namePlaceholder`: "Medicine name" / "Nazwa leku";
  - `medicine.amountPlaceholder`: "Amount (e.g. 5 ml)" / "Dawka (np. 5 ml)";
  - `medicine.reasonPlaceholder`: "Reason (optional)" / "Powód (opcjonalnie)";
  - `medicine.time`: "Time" / "Godzina";
  - `medicine.lastGiven`: "Last given: {{time}} ({{ago}} ago) · {{author}}" / "Ostatnio podano: {{time}} ({{ago}} temu) · {{author}}";
  - `medicine.add.title`: "Log medicine" / "Zapisz lek";
  - `medicine.edit.title`: "Edit medicine" / "Edytuj lek";
  - `medicine.edit.nameRequired`: "Enter the medicine name" / "Podaj nazwę leku";
  - `medicine.edit.amountRequired`: "Enter the amount" / "Podaj dawkę";
  - `medicine.edit.futureTime`: "The time can't be in the future" / "Godzina nie może być w przyszłości";
  - `format.today`: "Today" / "Dziś";
  - `format.yesterday`: "Yesterday" / "Wczoraj".
- **Typed routes:** Metro (`npx expo start --dev-client`) must have run once after adding `medicine-log.tsx`, before `npx tsc --noEmit`.

### Success Criteria:

#### Automated Verification:

- Jest passes, including the new helper and format tests, key parity and the hardcoded-string guard: `npm test`
- Type checking passes: `npx tsc --noEmit`
- Lint passes with no new warnings: `npm run lint`

#### Manual Verification:

- Medicine tab sits between Sleep and Settings on both phones; Log medicine saves a dose with time, name, amount and optional reason/note, shown under Today
- Chips list recent names; a tap fills name and amount; "Last given" shows for a matching name (also with different case) from either partner, and not for the dose being edited
- A time moved to last night lands under Yesterday; a future time shows its error; a missing name or amount shows its error
- A dose logged on one phone appears on the other within ~5 s as one row; editing on either phone updates both; clearing reason/note persists after reload
- Swipe-delete with confirm works for own and partner doses on both devices; an own delete made offline syncs later
- Texts are correct in English and Polish; no regressions on Contractions, Feeding, Sleep or Settings

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Testing Strategy

### Unit Tests:

- **Backend:** `MedicineDoseServiceTest` (upsert create, replace and clear; partner; stranger; `allowCreate = false`; blank fields; trimming; shared list; delete). `InsertIfAbsentRepositoryTest` (insert-once, blank-name CHECK).
- **Engine** (`entity-sync.test.ts` on `node:sqlite`): all existing rules with explicit `started_at` / `ended_at` configs, plus the point-in-time cases from Phase 2.
- **Helpers:** `medicine-dose.test.ts` (normalisation, last given, chips, day grouping); `entry-edit.test.ts` (`buildGivenAt`); `format.test.ts` (`formatDayLabel`).
- **Existing guards:** locale key parity and the hardcoded-string test.

### Integration Tests:

- None beyond the engine and repository tests. Native expo-sqlite and the deep link are verified on devices.

### Manual Testing Steps:

**Devices.** The agent runs every manual check first on the two-account simulator rig and attaches screenshots as evidence:
- an iPhone 17 simulator on account A;
- the `BabyTrack_API_35` Android emulator on account B;
- both linked as partners and driven with Maestro.

"Both phones" in the criteria means both devices of the rig. The user then gives the final confirmation on the physical iPhone and Galaxy S25 Ultra, or on the Pixel 9.


1. After Phase 2: a feeding, a sleep and a contraction each sync between the phones as before.
2. After Phase 3: invite → open the link on the other phone → accept → unlink, all from Settings.
3. With two linked phones, for a dose:
   - log it;
   - edit every field on the other phone;
   - delete it from the partner side.
   Each step shows on both phones within ~5 s as one row.
4. Log "Paracetamol" on one phone and type "paracetamol " on the other. The sheet shows "Last given" with the first phone's author.
5. At 00:30, log a dose at 23:45: it lands under Yesterday. Try 01:00: the future-time error appears.
6. Airplane mode: an own add, edit or delete saves locally and syncs later; a partner edit shows the save error.
7. Switch to Polish and repeat one add and one edit.

## Performance Considerations

A fourth entity polls every 5 s while a partner is linked. That is up to 200 more row writes per poll, on top of the open "Sync write load" follow-up from sleep-log, which would fix it for all entities at once. Grouping by day and the chip and "last given" lookups run over at most 200 in-memory rows per render, which is negligible.

## Migration Notes

- **Backend:** Flyway V9/V10 are additive. No existing table changes.
- **Local:** the new `medicine_doses` table is created on launch. `PRAGMA user_version` stays at 2, and the next local data migration still uses 3+.
- **Invite links:** links already shared (`babytrack://partner?token=…`) keep working through `+native-intent.tsx`. The backend is unchanged.
- **Old app builds** keep their Partner tab and never call `/api/medicine-doses`.

## References

- Roadmap item: `context/foundation/roadmap.md` S-07
- PRD: FR-020, FR-021, FR-022–024, §Non-Goals (no dosage advice)
- Engine and sleep pattern: `context/archive/2026-09-14-sleep-log/` (plan, reviews, follow-ups)
- Backend pattern: `backend/src/main/kotlin/com/babytrack/sleep/*`, `backend/src/test/kotlin/com/babytrack/InsertIfAbsentRepositoryTest.kt`
- Engine: `src/sync/entity-sync.ts`, `src/sync/use-entity-sync.ts`, `src/sync/__tests__/entity-sync.test.ts`
- Tab limit: `node_modules/react-native-screens/android/src/main/java/com/swmansion/rnscreens/gamma/tabs/host/TabsHost.kt:89-91`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Backend — medicine_doses domain

#### Automated

- [ ] 1.1 Backend tests pass: `cd backend && ./gradlew test`
- [ ] 1.2 Backend starts in dev profile and Flyway applies V9 and V10

#### Manual

- [ ] 1.3 PUT on a new uuid returns 201 with that id; repeating returns 200 with no second row
- [ ] 1.4 PUT ?create=false on a missing id returns 404; blank name or over-long amount returns 400
- [ ] 1.5 Partner's shared feed includes the dose; non-partner DELETE returns 404

### Phase 2: Sync engine for entries without an end

#### Automated

- [ ] 2.1 Jest passes, including the existing and new engine tests: `npm test`
- [ ] 2.2 Type checking passes: `npx tsc --noEmit`
- [ ] 2.3 Lint passes with no new warnings: `npm run lint`
- [ ] 2.4 No hardcoded start/end columns left in entity-sync.ts

#### Manual

- [ ] 2.5 Feeding, sleep and contraction log/edit/delete sync between the phones as one row within ~5 s
- [ ] 2.6 A running sleep or contraction still offers Continue / End now after a force close

### Phase 3: Partner moves into Settings

#### Automated

- [ ] 3.1 Jest passes, including the invite-link rewrite tests, key parity and the hardcoded-string guard: `npm test`
- [ ] 3.2 Type checking passes after typed routes regenerate: `npx tsc --noEmit`
- [ ] 3.3 Lint passes with no new warnings: `npm run lint`
- [ ] 3.4 The partner route is gone

#### Manual

- [ ] 3.5 Both phones show 4 tabs; Settings shows the partner section, then language and sign-out
- [ ] 3.6 Invite link opened on the other phone shows the accept prompt in Settings; accepting links both
- [ ] 3.7 Unlink from Settings works and the other lists drop the partner's entries
- [ ] 3.8 A link opened while on another tab switches to Settings with the prompt
- [ ] 3.9 Declined invite doesn't prompt again after leaving and returning; code input stays above the keyboard and Link works on first tap

### Phase 4: Medicine — data and UI

#### Automated

- [ ] 4.1 Jest passes, including the new helper and format tests, key parity and the hardcoded-string guard: `npm test`
- [ ] 4.2 Type checking passes: `npx tsc --noEmit`
- [ ] 4.3 Lint passes with no new warnings: `npm run lint`

#### Manual

- [ ] 4.4 Medicine tab between Sleep and Settings; Log medicine saves a dose shown under Today
- [ ] 4.5 Chips fill name and amount; "Last given" matches case-insensitively from either partner and skips the edited dose
- [ ] 4.6 Last-night time lands under Yesterday; future time, missing name and missing amount show their errors
- [ ] 4.7 Partner sync: dose appears on the other phone within ~5 s as one row; edits on either phone update both; cleared reason/note persists
- [ ] 4.8 Swipe-delete works for own and partner doses; an offline own delete syncs later
- [ ] 4.9 Texts correct in English and Polish; no regressions on other tabs
