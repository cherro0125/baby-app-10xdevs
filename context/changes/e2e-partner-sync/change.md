---
change_id: e2e-partner-sync
title: Two-device E2E tests of partner sync with Maestro
status: impl_reviewed
created: 2026-12-08
updated: 2026-12-11
archived_at: null
---

## Notes

two-device E2E tests of partner sync with Maestro on the iPhone 17 simulator (account A) and Android 35 emulator (account B): flows in .maestro/, an orchestration script that runs a step on one device and asserts on the other, stable testIDs instead of text (iOS is Polish, emulator English); cover feedings, sleeps and contractions now, medicine-log adds its flows in its phase 4
