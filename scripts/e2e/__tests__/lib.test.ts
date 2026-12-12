import {
  isLocalApiUrl,
  maestroArgs,
  makeRunId,
  metroUrlFor,
  parseCliArgs,
  parseEnvFile,
  runsToPrune,
  summarize,
  type Step,
  type StepResult,
} from '../lib.ts';
import { ALL_TEST_IDS } from '@/constants/test-ids';

import { OFFLINE_SYNC_TIMEOUT_MS, SCENARIOS, signInSteps } from '../scenarios.ts';

describe('isLocalApiUrl', () => {
  it.each([
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    'http://10.0.2.2:8080',
    'http://10.1.2.3:8080',
    'http://172.16.0.1:8080',
    'http://172.31.255.254:8080',
    'http://192.168.1.65:8080',
  ])('accepts %s', (url) => {
    expect(isLocalApiUrl(url)).toBe(true);
  });

  it.each([
    'https://babytrack-backend-abc123-ew.a.run.app',
    'http://172.32.0.1:8080',
    'http://172.15.0.1:8080',
    'http://192.169.1.1:8080',
    'http://8.8.8.8',
    'http://192.168.1.256:8080',
    'not a url',
    '',
  ])('rejects %s', (url) => {
    expect(isLocalApiUrl(url)).toBe(false);
  });
});

describe('makeRunId', () => {
  it('is e2e-MMDD-HHMMSS in local time', () => {
    expect(makeRunId(new Date(2026, 11, 8, 9, 5, 7))).toBe('e2e-1208-090507');
  });

  it('keeps the longest note under 40 characters', () => {
    const note = `${makeRunId(new Date(2026, 11, 31, 23, 59, 59))}-contraction-edited`;
    expect(note.length).toBeLessThan(40);
  });
});

describe('metroUrlFor', () => {
  it('uses the Mac host on iOS and the emulator alias on Android', () => {
    expect(metroUrlFor('ios', '192.168.1.65')).toBe('http://192.168.1.65:8081');
    expect(metroUrlFor('android', '192.168.1.65')).toBe('http://10.0.2.2:8081');
  });
});

describe('maestroArgs', () => {
  const step: Step = {
    scenario: 'setup',
    label: 'open app',
    device: 'ios',
    flow: '.maestro/common/open-app.yaml',
    env: { METRO_URL: 'http%3A%2F%2F192.168.1.65%3A8081', NOTE: 'a b=c&d' },
  };

  it('passes each variable as one -e argument, unsplit', () => {
    expect(maestroArgs('UDID-1', step)).toEqual([
      '--device',
      'UDID-1',
      'test',
      '.maestro/common/open-app.yaml',
      '-e',
      'METRO_URL=http%3A%2F%2F192.168.1.65%3A8081',
      '-e',
      'NOTE=a b=c&d',
    ]);
  });
});

describe('parseEnvFile', () => {
  it('reads keys, skips comments and strips quotes', () => {
    const env = parseEnvFile('# comment\n\nEXPO_PUBLIC_API_URL=http://192.168.1.65:8080\nQUOTED="x=y"\n');
    expect(env).toEqual({ EXPO_PUBLIC_API_URL: 'http://192.168.1.65:8080', QUOTED: 'x=y' });
  });
});

describe('parseCliArgs', () => {
  it('parses --only and --allow-non-local', () => {
    expect(parseCliArgs(['--only', 'feeding', '--allow-non-local'])).toEqual({ only: 'feeding', allowNonLocal: true });
    expect(parseCliArgs(['--only=sleep'])).toEqual({ only: 'sleep', allowNonLocal: false });
    expect(parseCliArgs([])).toEqual({ only: null, allowNonLocal: false });
  });

  it('rejects unknown or incomplete arguments', () => {
    expect(() => parseCliArgs(['--onyl', 'feeding'])).toThrow('Unknown argument');
    expect(() => parseCliArgs(['--only'])).toThrow('--only needs');
  });
});

describe('summarize', () => {
  const pass: StepResult = { scenario: 'feeding', label: 'add on iOS', device: 'ios', status: 'pass', ms: 12_300 };

  it('reports a clean run', () => {
    const text = summarize([pass, { ...pass, label: 'visible on Android', device: 'android', ms: 8_000 }]);
    expect(text).toMatch(/^PASS +feeding +add on iOS +ios +12.3s/m);
    expect(text).toContain('12.3s');
    expect(text.split('\n').at(-1)).toBe('PASS: 2/2 steps');
  });

  it('reports failures and skipped steps with the error', () => {
    const text = summarize([
      pass,
      { ...pass, label: 'visible on Android', device: 'android', status: 'fail', error: 'Assertion is false' },
      { ...pass, label: 'edit on Android', device: 'android', status: 'skip', ms: 0 },
    ]);
    expect(text).toMatch(/^FAIL +feeding +visible on Android/m);
    expect(text).toContain('Assertion is false');
    expect(text).toContain('SKIP');
    expect(text.split('\n').at(-1)).toBe('FAIL: 1 failed, 1 skipped, 1 passed of 3 steps');
  });
});

describe('runsToPrune', () => {
  const run = (name: string, mtimeMs: number) => ({ name, mtimeMs });

  it('drops the oldest runs by modification time, keeping the current one and ignoring other folders', () => {
    const dirs = [run('e2e-1208-100000', 2), run('notes', 0), run('e2e-1207-090000', 1), run('e2e-1208-110000', 3)];
    expect(runsToPrune(dirs, 2, 'e2e-1208-110000')).toEqual(['e2e-1207-090000']);
    expect(runsToPrune([run('e2e-1208-100000', 1)], 10, 'e2e-1208-100000')).toEqual([]);
  });

  it('keeps a January run over older December runs (run ids have no year)', () => {
    const december = Array.from({ length: 10 }, (_, i) => run(`e2e-1231-0000${i}`, i));
    expect(runsToPrune([...december, run('e2e-0102-090000', 100)], 10, 'e2e-0102-090000')).toEqual(['e2e-1231-00000']);
  });
});

describe('scenarios', () => {
  const ctx = { runId: 'e2e-1208-100000', syncTimeoutMs: 20_000 };

  it('feeding: add iOS → visible Android → edit Android → visible iOS → delete iOS → gone Android', () => {
    const feeding = SCENARIOS.find((s) => s.name === 'feeding');
    const steps = feeding!.steps(ctx);
    expect(steps.map((s) => [s.device, s.flow])).toEqual([
      ['ios', '.maestro/feeding/add.yaml'],
      ['android', '.maestro/common/assert-visible.yaml'],
      ['android', '.maestro/feeding/edit.yaml'],
      ['ios', '.maestro/common/assert-visible.yaml'],
      ['ios', '.maestro/feeding/delete.yaml'],
      ['android', '.maestro/common/assert-gone.yaml'],
    ]);
    expect(steps[0].env.NOTE).toBe('e2e-1208-100000-feeding');
    expect(steps[2].env.NEW_NOTE).toBe('e2e-1208-100000-feeding-edited');
    expect(steps[5].env).toMatchObject({ NOTE: 'e2e-1208-100000-feeding-edited', TIMEOUT_MS: '20000' });
  });

  it('runs feeding, sleep, contraction and offline by default', () => {
    expect(SCENARIOS.map((s) => s.name)).toEqual(['feeding', 'sleep', 'contraction', 'offline']);
  });

  it('sleep starts on Android and contraction on iOS, each on its own screen', () => {
    const first = (name: string) => SCENARIOS.find((s) => s.name === name)!.steps(ctx);
    expect(first('sleep').map((s) => [s.device, s.flow])).toEqual([
      ['android', '.maestro/sleep/add.yaml'],
      ['ios', '.maestro/common/assert-visible.yaml'],
      ['ios', '.maestro/sleep/edit.yaml'],
      ['android', '.maestro/common/assert-visible.yaml'],
      ['android', '.maestro/sleep/delete.yaml'],
      ['ios', '.maestro/common/assert-gone.yaml'],
    ]);
    expect(first('sleep')[1].env).toMatchObject({ ROUTE: 'babytrack://sleep-log', SCREEN_ID: 'screen-sleep' });
    expect(first('contraction')[0]).toMatchObject({ device: 'ios', flow: '.maestro/contraction/add.yaml' });
    expect(first('contraction')[1].env).toMatchObject({ ROUTE: 'babytrack:///', SCREEN_ID: 'screen-contractions' });
  });

  it('offline: airplane mode around the Android add, then a slower check on iOS', () => {
    const steps = SCENARIOS.find((s) => s.name === 'offline')!.steps(ctx);
    expect(steps.map((s) => [s.device, s.flow])).toEqual([
      ['android', '.maestro/feeding/add.yaml'],
      ['ios', '.maestro/common/assert-visible.yaml'],
      ['android', '.maestro/feeding/delete.yaml'],
      ['ios', '.maestro/common/assert-gone.yaml'],
    ]);
    expect(steps[0]).toMatchObject({ before: 'airplane-on', after: 'airplane-off', env: { NOTE: 'e2e-1208-100000-offline' } });
    expect(steps[1].env.TIMEOUT_MS).toBe(String(OFFLINE_SYNC_TIMEOUT_MS));
    expect(steps.slice(1).every((s) => !s.before && !s.after)).toBe(true);
  });

  it('uses notes the flows can put into a regex as-is, and screen ids the app renders', () => {
    for (const scenario of SCENARIOS) {
      for (const step of scenario.steps(ctx)) {
        // Flows match `(.*, )?${NOTE}` as a regex: no metacharacters allowed
        for (const note of [step.env.NOTE, step.env.NEW_NOTE].filter(Boolean)) expect(note).toMatch(/^[a-z0-9-]+$/);
        if (step.env.SCREEN_ID) expect(ALL_TEST_IDS).toContain(step.env.SCREEN_ID);
      }
    }
  });

  it('signs in A with a reset on iOS and B on Android, with a url-encoded Metro URL', () => {
    const steps = signInSteps({ metroUrl: { ios: 'http://192.168.1.65:8081', android: 'http://10.0.2.2:8081' } });
    expect(steps[0].env).toEqual({ METRO_URL: 'http%3A%2F%2F192.168.1.65%3A8081', CLEAR: 'true' });
    expect(steps.slice(2).map((s) => [s.device, s.env.ACCOUNT, s.env.RESET])).toEqual([
      ['ios', 'A', 'true'],
      ['android', 'B', 'false'],
    ]);
  });
});
