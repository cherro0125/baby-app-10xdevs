import type { SleepType } from '@/db/types';

/**
 * E2E identifiers (`testID`) shared by the components and the Maestro flows in `.maestro/`.
 * Flows use the literal values; `src/__tests__/test-ids.test.ts` checks they all exist here.
 */
export const TEST_IDS = {
  screenContractions: 'screen-contractions',
  screenFeeding: 'screen-feeding',
  screenSleep: 'screen-sleep',
  signInGoogle: 'sign-in-google',

  contractionStart: 'contraction-start',
  contractionStop: 'contraction-stop',
  contractionNoteInput: 'contraction-note-input',
  contractionSave: 'contraction-save',
  contractionRow: 'contraction-row',
  contractionDelete: 'contraction-delete',
  contractionDeleteConfirm: 'contraction-delete-confirm',

  feedingStart: 'feeding-start',
  feedingStop: 'feeding-stop',
  feedingNoteInput: 'feeding-note-input',
  feedingSave: 'feeding-save',
  feedingRow: 'feeding-row',
  feedingDelete: 'feeding-delete',
  feedingDeleteConfirm: 'feeding-delete-confirm',

  sleepStart: 'sleep-start',
  sleepStop: 'sleep-stop',
  sleepNoteInput: 'sleep-note-input',
  sleepSave: 'sleep-save',
  sleepRow: 'sleep-row',
  sleepDelete: 'sleep-delete',
  sleepDeleteConfirm: 'sleep-delete-confirm',
} as const;

export function contractionStrengthId(strength: number): string {
  return `contraction-strength-${strength}`;
}

export function sleepTypeId(type: SleepType): string {
  return `sleep-type-${type.toLowerCase()}`;
}

/** Every identifier the app can render, for the drift guard. */
export const ALL_TEST_IDS: readonly string[] = [
  ...Object.values(TEST_IDS),
  ...Array.from({ length: 10 }, (_, i) => contractionStrengthId(i + 1)),
  ...(['NAP', 'NIGHT', 'OTHER'] as const).map(sleepTypeId),
];
