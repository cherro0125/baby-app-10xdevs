import { STRENGTH_LEVELS } from '@/components/contraction-strength';
import { SLEEP_TYPE_KEYS } from '@/components/sleep-types';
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
  devLoginError: 'dev-login-error',

  contractionStart: 'contraction-start',
  contractionStop: 'contraction-stop',
  contractionNoteInput: 'contraction-note-input',
  contractionSave: 'contraction-save',
  contractionDelete: 'contraction-delete',
  contractionDeleteConfirm: 'contraction-delete-confirm',

  feedingStart: 'feeding-start',
  feedingStop: 'feeding-stop',
  feedingNoteInput: 'feeding-note-input',
  feedingSave: 'feeding-save',
  feedingDelete: 'feeding-delete',
  feedingDeleteConfirm: 'feeding-delete-confirm',

  sleepStart: 'sleep-start',
  sleepStop: 'sleep-stop',
  sleepNoteInput: 'sleep-note-input',
  sleepSave: 'sleep-save',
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
  ...STRENGTH_LEVELS.map(contractionStrengthId),
  ...(Object.keys(SLEEP_TYPE_KEYS) as SleepType[]).map(sleepTypeId),
];
