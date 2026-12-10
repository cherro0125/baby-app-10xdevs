// Cross-device scenarios as data: ordered steps, each a Maestro flow on one device.
import type { Platform, Step } from './lib.ts';

export interface ScenarioContext {
  runId: string;
  /** How long an assertion waits for sync from the other device */
  syncTimeoutMs: number;
}

export interface Scenario {
  name: string;
  steps: (ctx: ScenarioContext) => Step[];
}

const DEVICE_NAME: Record<Platform, string> = { ios: 'iOS', android: 'Android' };

/** Reconnecting after airplane mode and uploading the queued entry takes longer than a normal sync */
export const OFFLINE_SYNC_TIMEOUT_MS = 30_000;

/** Where an entity's entries are listed: deep link and the screen root's test id. */
interface EntityScreen {
  route: string;
  screenId: string;
}

function visible(scenario: string, device: Platform, screen: EntityScreen, note: string, ctx: ScenarioContext): Step {
  return {
    scenario,
    label: `visible on ${DEVICE_NAME[device]}: ${note}`,
    device,
    flow: '.maestro/common/assert-visible.yaml',
    env: { ROUTE: screen.route, SCREEN_ID: screen.screenId, NOTE: note, TIMEOUT_MS: String(ctx.syncTimeoutMs) },
    check: true,
  };
}

function gone(scenario: string, device: Platform, screen: EntityScreen, note: string, ctx: ScenarioContext): Step {
  return {
    scenario,
    label: `gone on ${DEVICE_NAME[device]}: ${note}`,
    device,
    flow: '.maestro/common/assert-gone.yaml',
    env: { ROUTE: screen.route, SCREEN_ID: screen.screenId, NOTE: note, TIMEOUT_MS: String(ctx.syncTimeoutMs) },
    check: true,
  };
}

function act(scenario: string, device: Platform, action: string, entity: string, env: Record<string, string>): Step {
  return {
    scenario,
    label: `${action} on ${DEVICE_NAME[device]}`,
    device,
    flow: `.maestro/${entity}/${action}.yaml`,
    env,
  };
}

/**
 * add on `first` → visible on the other → edit there → visible on `first` → delete on `first` → gone on the other.
 * Notes are `<runId>-<entity>` and `…-edited`, so nothing from another run can satisfy a check.
 */
function crudScenario(entity: string, screen: EntityScreen, first: Platform): Scenario {
  const other: Platform = first === 'ios' ? 'android' : 'ios';
  return {
    name: entity,
    steps: (ctx) => {
      const note = `${ctx.runId}-${entity}`;
      const edited = `${note}-edited`;
      return [
        act(entity, first, 'add', entity, { NOTE: note }),
        visible(entity, other, screen, note, ctx),
        act(entity, other, 'edit', entity, { NOTE: note, NEW_NOTE: edited }),
        visible(entity, first, screen, edited, ctx),
        act(entity, first, 'delete', entity, { NOTE: edited }),
        gone(entity, other, screen, edited, ctx),
      ];
    },
  };
}

const FEEDING: EntityScreen = { route: 'babytrack://feeding-log', screenId: 'screen-feeding' };
const SLEEP: EntityScreen = { route: 'babytrack://sleep-log', screenId: 'screen-sleep' };
const CONTRACTIONS: EntityScreen = { route: 'babytrack:///', screenId: 'screen-contractions' };

/**
 * Local-first: Android logs a feeding in airplane mode; once back online it must reach iOS.
 * The runner turns airplane mode on before the add and off after it, also when the add fails.
 */
const offlineScenario: Scenario = {
  name: 'offline',
  steps: (ctx) => {
    const note = `${ctx.runId}-offline`;
    const slowSync = { ...ctx, syncTimeoutMs: OFFLINE_SYNC_TIMEOUT_MS };
    return [
      {
        ...act('offline', 'android', 'add', 'feeding', { NOTE: note }),
        label: 'add on Android in airplane mode',
        before: 'airplane-on',
        after: 'airplane-off',
      },
      visible('offline', 'ios', FEEDING, note, slowSync),
      act('offline', 'android', 'delete', 'feeding', { NOTE: note }),
      gone('offline', 'ios', FEEDING, note, ctx),
    ];
  },
};

/** Default run order */
export const SCENARIOS: readonly Scenario[] = [
  crudScenario('feeding', FEEDING, 'ios'),
  crudScenario('sleep', SLEEP, 'android'),
  crudScenario('contraction', CONTRACTIONS, 'ios'),
  offlineScenario,
];

export interface SignInContext {
  metroUrl: Record<Platform, string>;
}

/** Fresh app state on both devices, then test account A (iOS, with server reset) and B (Android). */
export function signInSteps(ctx: SignInContext): Step[] {
  const open = (device: Platform): Step => ({
    scenario: 'setup',
    label: `open app on ${DEVICE_NAME[device]}`,
    device,
    flow: '.maestro/common/open-app.yaml',
    env: { METRO_URL: encodeURIComponent(ctx.metroUrl[device]), CLEAR: 'true' },
  });
  const login = (device: Platform, account: 'A' | 'B', reset: boolean): Step => ({
    scenario: 'setup',
    label: `dev-login ${account} on ${DEVICE_NAME[device]}`,
    device,
    flow: '.maestro/common/dev-login.yaml',
    env: { ACCOUNT: account, RESET: String(reset) },
  });
  return [open('ios'), open('android'), login('ios', 'A', true), login('android', 'B', false)];
}
