# Lessons Learned

> Append-only register of recurring rules and patterns. Re-read at start by /10x-frame, /10x-research, /10x-plan, /10x-plan-review, /10x-implement, /10x-impl-review.

## Always use typed route strings from expo-router

- **Context**: Expo Router navigation
- **Problem**: Runtime crash on navigation
- **Rule**: Always use typed route strings from expo-router
- **Applies to**: plan, implement, impl-review

## All user-visible strings go through `t()` with EN and PL keys

- **Context**: Any UI work (screens, components, modals, error messages, placeholders, accessibility labels)
- **Problem**: S-01 deferred Polish and every later slice shipped hardcoded English, so the PRD's EN/PL requirement needed a dedicated retrofit change (`language-switch`)
- **Rule**: Render every user-visible string via `t()` from `react-i18next`; add the key to both `src/i18n/locales/en.ts` and `pl.ts` in the same change; format times/durations/amounts with `src/i18n/format.ts`. `src/__tests__/no-hardcoded-strings.test.ts` and the locale parity test enforce this
- **Applies to**: plan, implement, impl-review

## Run the two-device E2E for sync, entry-screen and partner changes

- **Context**: Any plan or implementation that touches sync (`src/sync/`, entity hooks, backend entity endpoints), entry screens and sheets, or partner behaviour
- **Problem**: Partner-sync regressions only show up across two signed-in, linked devices, so they used to be found by hand-clicking two phones after each phase. The E2E run also surfaced real app bugs no unit test caught: the Android keyboard hiding Save (BT-70) and an expo-sqlite race on Android (BT-71)
- **Rule**: List `npm run e2e:sync` (or `-- --only <scenario>`) under Automated Verification of such phases. A new synced entity adds `TEST_IDS`, `.maestro/<entity>/{add,edit,delete}.yaml` and a scenario in `scripts/e2e/scenarios.ts` in the same change
- **Applies to**: plan, plan-review, implement, impl-review
