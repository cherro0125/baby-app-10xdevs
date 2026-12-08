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

function visible(scenario: string, device: Platform, route: string, note: string, ctx: ScenarioContext): Step {
  return {
    scenario,
    label: `visible on ${DEVICE_NAME[device]}: ${note}`,
    device,
    flow: '.maestro/common/assert-visible.yaml',
    env: { ROUTE: route, NOTE: note, TIMEOUT_MS: String(ctx.syncTimeoutMs) },
    check: true,
  };
}

function gone(scenario: string, device: Platform, route: string, note: string, ctx: ScenarioContext): Step {
  return {
    scenario,
    label: `gone on ${DEVICE_NAME[device]}: ${note}`,
    device,
    flow: '.maestro/common/assert-gone.yaml',
    env: { ROUTE: route, NOTE: note, TIMEOUT_MS: String(ctx.syncTimeoutMs) },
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
function crudScenario(entity: string, route: string, first: Platform): Scenario {
  const other: Platform = first === 'ios' ? 'android' : 'ios';
  return {
    name: entity,
    steps: (ctx) => {
      const note = `${ctx.runId}-${entity}`;
      const edited = `${note}-edited`;
      return [
        act(entity, first, 'add', entity, { NOTE: note }),
        visible(entity, other, route, note, ctx),
        act(entity, other, 'edit', entity, { NOTE: note, NEW_NOTE: edited }),
        visible(entity, first, route, edited, ctx),
        act(entity, first, 'delete', entity, { NOTE: edited }),
        gone(entity, other, route, edited, ctx),
      ];
    },
  };
}

export const SCENARIOS: readonly Scenario[] = [
  crudScenario('feeding', 'babytrack://feeding-log', 'ios'),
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
